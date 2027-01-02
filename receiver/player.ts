import { existsSync, readdirSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";

export type Outcome = { ok: true } | { ok: false; error: string };
type Message = {
  request_id?: number;
  error?: string;
  data?: unknown;
  event?: string;
  playlist_entry_id?: number;
  reason?: string;
  file_error?: string;
  /** Of a line of mpv's log. */
  text?: string;
  args?: string[];
  /** Of a property observed. */
  name?: string;
};

/** On the picture, until a moment of the clock. */
type Shown = { text: string; until: number };

type Track = { id: number; type: string; lang?: string; title?: string; selected: boolean; forced?: boolean };
export type SubtitleTrack = Track & { "external-filename"?: string };

// mpv's own j cycles through the loaded subtitles; this one fetches some.
const SUBTITLE_KEY = "Alt+j";
// mpv's own moves in its playlist, which holds a single video.
const NEXT_KEY = ">";
const PREVIOUS_KEY = "<";
// mpv's own _ also cycles to "no video", which closes the window and leaves no way back.
const QUALITY_KEY = "_";
// Pressed by the receiver alone, as mpv takes several commands at once from a key only.
const OUTPUTS_KEY = "Ctrl+Alt+Shift+F12";

/** The track of an episode that is the same as one chosen in another, if its language is named the same. */
function sameTrack<T extends Track>(tracks: T[], { lang, title, forced }: Chosen): T | undefined {
  const same = tracks.filter((t) => t.lang === lang && Boolean(t.forced) === Boolean(forced));
  const titled = same.filter((t) => t.title === title);
  const best = titled.length ? titled : same;
  return best.find((t) => t.selected) ?? best[0];
}

export type VideoTrack = { id: number; type: string; selected: boolean; "demux-h"?: number };

/** The video track after the one playing, among those of the stream; null when there is no other. */
export function nextVideoTrack(tracks: VideoTrack[]): { track: VideoTrack; label: string } | null {
  const videos = tracks.filter((t) => t.type === "video");
  if (videos.length < 2) return null;
  const index = (videos.findIndex((t) => t.selected) + 1) % videos.length;
  const track = videos[index]!;
  const height = track["demux-h"] ? `${track["demux-h"]}p` : `track ${track.id}`;
  return { track, label: `${height} (${index + 1} of ${videos.length})` };
}

export type PlayRequest = {
  url: string;
  headers?: Record<string, string>;
  start?: number;
  title?: string;
  /** Let yt-dlp turn a web page into a stream. */
  resolvePage: boolean;
  /** The address is the one of a list of segments: HLS or DASH. */
  segmented?: boolean;
  /**
   * Called each time it gets the screen. After a swap, says whether to look for subtitles, those showing
   * before having been fetched; undefined at a cast.
   */
  onShown?: (lookForSubtitles?: boolean) => void;
};

/** What makes a track the same one in another episode. Its number does not. */
type Chosen = Pick<Track, "lang" | "title" | "forced"> & { fetched?: boolean };

/** What the owner set in a player, for the next one. */
export type Settings = {
  /** mpv's own properties. */
  properties: Partial<Record<(typeof CARRIED)[number], unknown>>;
  /** Undefined when there was nothing to choose from. */
  audio?: Chosen;
  subtitles?: Chosen | "off";
};
const CARRIED = ["volume", "mute", "speed", "sub-visibility"] as const;

export type PlayerOptions = {
  /** The subtitles to ask yt-dlp for. */
  ytdlSubtitles: string;
  /** mpv options of the user, which win over the receiver's. */
  extraArgs?: string[];
  /** How much of a video the player may hold. */
  bufferBytes: number;
  /** Where it is held; mpv's own folder by default. */
  bufferDirectory?: string;
  /** Seconds of video to fetch per second, besides those played, past the first `FULL_SPEED`. No limit by default. */
  loadSpeed?: number;
  /** Start with no picture and no sound, paused. */
  hidden?: boolean;
};

export type Buffered = {
  /** Seconds fetched after the position. */
  ahead: number;
  /** Nothing is left to fetch after the position. */
  toEnd: boolean;
  /** The player holds about all it may. */
  full: boolean;
  /** Length of the video in seconds, when known. */
  length: number | null;
};

type CacheState = {
  "cache-duration"?: number;
  "eof-cached"?: boolean;
  "seekable-ranges"?: { start: number; end: number }[];
  "file-cache-bytes"?: number;
};

/** Seconds of video to have again before resuming after a stall. */
const WAIT_AFTER_STALL = 20;
/** The same when the video has just started or moved: it runs short for a moment even on a healthy server. */
const WAIT_AT_START = 1;
/** Seconds played after which running short is a stall. */
const STARTED_AFTER = 5;
/** Seconds the name of a video stays on the picture. */
const NAME_SHOWS = 4;
/** A video that stops with more seconds than this left has not ended: its stream broke off. */
const END_WITHIN = 15;
/** Seconds to fetch ahead while the loading is held: mpv's own, without a cache. */
const HELD = 1;
/** Seconds to fetch ahead at most for the start of a video opened while the loading is held or limited. */
const OPENING = 20;
/** Seconds fetched ahead at full speed, before the pace asked. */
const FULL_SPEED = 60;
/** Seconds between two steps of the pace. */
const PACE_EVERY = 5;
/** Seconds left to mpv to answer a command. */
const ANSWERS_WITHIN = 15;
const NO_ANSWER = `no answer in ${ANSWERS_WITHIN} s`;
/** Seconds left to mpv to exit by itself, before it is killed. */
const EXITS_WITHIN = 3;
/** A site that asks to wait longer than this, in seconds, refuses the video. */
const WAIT_AT_MOST = 20;
/**
 * mpv rounds the position it tells to the microsecond. Rounded down at the first frame, it is before all
 * that was fetched, and a seek there would fetch the beginning again. This much further is the same frame.
 */
const A_HAIR = 0.0001;

/**
 * For a video in segments. On "too many requests", waits as long as the site asks, up to 4294 s, the most
 * FFmpeg takes. It would skip that segment otherwise, then the next ones, each with one more request.
 */
const WAIT_FOR_SEGMENTS = {
  reconnect: "1",
  reconnect_on_http_error: "429",
  reconnect_delay_max: "4294",
  reconnect_delay_total_max: "4294",
};

const MPV_ARGS = [
  "--idle=yes",
  "--force-window=no",
  // A video stays open at its end: the player kept for previous may be there, and a stream that broke off
  // has to stay on the screen.
  "--keep-open=yes",
  "--keep-open-pause=no",
  "--fullscreen",
  "--hwdec=auto-safe",
  // H.264 up to 1080p first: the Pi 5 plays it in software without trouble.
  "--ytdl-format=bestvideo[height<=1080][vcodec^=avc1]+bestaudio/best[height<=1080]/best",
  "--cache-on-disk=yes",
  `--cache-pause-wait=${WAIT_AFTER_STALL}`,
  "--cache-pause-initial=no",
  // The status line would fill the receiver's output, with a line per frame.
  "--msg-level=statusline=no",
];

/**
 * mpv never limits nor shrinks the file of its buffer. So most of what a player may hold goes to the
 * file, and once that is full, the rest of the video passes through memory, in the part left here.
 */
function memoryShare(bufferBytes: number) {
  const back = Math.floor(bufferBytes / 32);
  const ahead = 3 * back;
  return { ahead, back, file: bufferBytes - ahead - back };
}

/**
 * Without a display, mpv plays the sound alone. A shell opened over SSH or in an old tmux session does
 * not name the desktop's: find it. None at all is fine too, as mpv can draw without a desktop.
 */
export function displayFor(env: Record<string, string | undefined>, files = readdirSync): Record<string, string> {
  if (env.WAYLAND_DISPLAY || env.DISPLAY || !env.XDG_RUNTIME_DIR) return {};
  try {
    const socket = files(env.XDG_RUNTIME_DIR).find((name) => /^wayland-\d+$/.test(name));
    return socket ? { WAYLAND_DISPLAY: socket } : {};
  } catch {
    return {};
  }
}

/** One long-lived mpv, driven over its JSON IPC socket. Once it is closed, no other is started. */
export class Player {
  private socket: Socket | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<number, (m: Message) => void>();
  private outcomes = new Map<number, Outcome>();
  private waiters = new Map<number, (o: Outcome) => void>();
  private currentEntry = 0;
  /** The playlist entry of the last request, or null while it is being asked. */
  private requested: number | null = null;
  private proc: Bun.Subprocess | null = null;
  /** It was told to close. */
  private closed = false;
  /** mpv has gone, or is going. */
  private quitting = false;
  /** It left a command without an answer, and has said nothing since. */
  private hangs = false;
  private exiting: Promise<number | "killed" | undefined> | null = null;
  private hidden: boolean;
  /** The seconds to fetch ahead, when not as much as the player may hold. */
  private loadLimit: number | null = null;
  /** The seconds ahead that the pace allows for now. */
  private paced: number;
  private pacer: Timer | undefined;
  /** A video was opened with such a limit, and its start is not fetched yet. */
  private opening = false;
  /** What the player was started with, to put back after hiding or holding. */
  private initial: Record<string, unknown> = {};
  /** Position of the last start or seek, or null until it plays from there. */
  private startedAt: number | null = null;
  /** The playlist entry whose buffer file is full. */
  private fullEntry: number | null = null;
  /** The last HTTP error met while reading the video. */
  private httpError: string | null = null;
  /** There is a picture to write on: the video plays from its last start or seek. */
  private playing = false;
  /** The name to show once it plays. */
  private nameToShow: string | null = null;
  private name: Shown | null = null;
  private said: Shown | null = null;
  private nextWrite: Timer | undefined;
  /** The message that the stream broke off is on the picture. */
  private brokeOff = false;
  /** It was at its end when it gave the screen back. */
  private leftAtEnd = false;
  /** The files of the subtitles added. */
  private fetched = new Set<string>();
  /** What the video was asked to start with, and the tracks it then had, by number. */
  private given: { settings: Settings; audio?: number; sub?: number } | null = null;

  /** Called when the subtitle key is pressed in the player's window. */
  onSubtitleKey = () => {};
  /** Called when the next-episode key is pressed in the player's window. */
  onNextKey = () => {};
  /** Called when the previous-episode key is pressed in the player's window. */
  onPreviousKey = () => {};
  /** Called when the video has played to its end. */
  onEnded = () => {};
  /** Called when the stream broke off well before the end, with the reason when known. What was fetched stays open. */
  onBrokeOff = (_reason: string | null) => {};
  /** Called when mpv has gone, whoever closed it. */
  onClosed = () => {};

  constructor(private socketPath: string, private options: PlayerOptions) {
    this.hidden = options.hidden ?? false;
    this.paced = options.loadSpeed ? FULL_SPEED : Infinity;
  }

  /** Starts mpv, with no video yet. */
  start() {
    return this.ensureRunning();
  }

  /** With the `settings` of another player, or else those this one has. */
  async play(req: PlayRequest, settings?: Settings): Promise<Outcome> {
    this.requested = null;
    this.given = null;
    await this.ensureRunning();
    await this.clearTexts();
    const { "User-Agent": userAgent = "", Referer: referrer = "", ...others } = req.headers ?? {};
    await this.set("user-agent", userAgent || "mpv");
    await this.set("referrer", referrer);
    await this.set("http-header-fields", Object.entries(others).map(([k, v]) => `${k}: ${v}`));
    // mpv's own reader, from 0.42 on, skips the segments refused for a while, but is better at whole files.
    await this.set("curl-enabled", !req.segmented).catch(() => {});
    const waiting = req.segmented ? WAIT_FOR_SEGMENTS : {};
    await this.set("stream-lavf-o", { ...waiting, ...(this.initial["stream-lavf-o"] as object) });
    await this.set("ytdl", req.resolvePage);
    // yt-dlp's subtitles are listed but stay hidden until asked for.
    await this.set("ytdl-raw-options", { "write-subs": "", "write-auto-subs": "", "sub-langs": this.options.ytdlSubtitles });
    await this.set("sid", req.resolvePage || settings?.subtitles === "off" ? "no" : "auto");
    await this.preferLanguages(settings);
    if (settings) await this.setProperties(settings);
    await this.set("sub-delay", 0);
    await this.set("force-media-title", req.title ?? "");
    await this.set("start", req.start ? String(Math.floor(req.start)) : "none");
    await this.set("pause", this.hidden);
    this.opening = this.loadLimit !== null;
    if (this.options.loadSpeed) this.paced = FULL_SPEED;
    await this.set("cache-secs", this.secondsToLoad());
    const { playlist_entry_id: id } = (await this.command("loadfile", req.url, "replace")) as {
      playlist_entry_id: number;
    };
    this.requested = id;
    const outcome = await this.waitFor(id);
    if (outcome.ok) {
      if (settings) await this.chooseTracks(settings);
      return outcome;
    }
    // mpv tells its log after the rest: let it come.
    await this.command("get_property", "pid").catch(() => {});
    return { ok: false, error: this.httpError ?? outcome.error };
  }

  async status() {
    if (!this.socket) return { state: "idle" as const };
    const [idle, paused, atEnd, title, position, duration] = await Promise.all(
      ["idle-active", "pause", "eof-reached", "media-title", "time-pos", "duration"].map((n) =>
        this.command("get_property", n).catch(() => null),
      ),
    );
    if (idle) return { state: "idle" as const };
    return { state: paused || atEnd ? ("paused" as const) : ("playing" as const), title, position, duration };
  }

  /** What the owner set. A language its video lacks is still the one chosen, until another is. */
  async settings(): Promise<Settings> {
    const properties: Settings["properties"] = {};
    for (const name of CARRIED) properties[name] = await this.command("get_property", name);
    const tracks = await this.tracks();
    const [audio, sub] = ["audio", "sub"].map((type) => tracks.find((t) => t.type === type && t.selected));
    const chosen = (track: SubtitleTrack): Chosen => ({
      lang: track.lang,
      title: track.title,
      forced: track.forced,
      fetched: this.isFetched(track),
    });
    const { given } = this;
    const subtitles = sub ? chosen(sub) : tracks.some((t) => t.type === "sub") ? "off" : undefined;
    return {
      properties,
      audio: (given?.audio === audio?.id && given?.settings.audio) || (audio && chosen(audio)),
      subtitles: (given?.sub === sub?.id && given?.settings.subtitles) || subtitles,
    };
  }

  /** Whether the subtitles wanted had been fetched for the episode before, and have to be for this one. */
  async lacksSubtitles(): Promise<boolean> {
    const { properties, subtitles } = await this.settings();
    if (!properties["sub-visibility"] || !subtitles || subtitles === "off" || !subtitles.fetched) return false;
    return !(await this.tracks()).some((t) => t.selected && this.isFetched(t));
  }

  private async tracks() {
    return (await this.command("get_property", "track-list")) as SubtitleTrack[];
  }

  private isFetched(track: SubtitleTrack) {
    return this.fetched.has(track["external-filename"] ?? "");
  }

  private async setProperties({ properties }: Settings) {
    for (const [name, value] of Object.entries(properties)) await this.set(name, value);
  }

  /** mpv knows the several names of a language, and takes the stream's default when none is there. */
  private async preferLanguages({ audio, subtitles }: Partial<Settings> = {}) {
    const initial = (name: string) => this.initial[name] as string[];
    const read = subtitles === "off" || subtitles?.forced ? undefined : subtitles?.lang;
    await this.set("alang", audio?.lang ? [audio.lang, ...initial("alang")] : initial("alang"));
    await this.set("slang", read ? [read, ...initial("slang")] : initial("slang"));
  }

  /** Of the video open. Leaves a track that is already right, as mpv fetches another one again. */
  private async chooseTracks(settings: Settings) {
    const { audio, subtitles } = settings;
    await this.preferLanguages(settings);
    const tracks = await this.tracks();
    if (audio) await this.choose("aid", tracks.filter((t) => t.type === "audio"), audio);
    if (subtitles === "off") await this.set("sid", "no");
    else if (subtitles) await this.choose("sid", tracks.filter((t) => t.type === "sub"), subtitles);
    const now = (await this.tracks()).filter((t) => t.selected);
    this.given = { settings, audio: now.find((t) => t.type === "audio")?.id, sub: now.find((t) => t.type === "sub")?.id };
  }

  private async choose(property: "aid" | "sid", tracks: SubtitleTrack[], chosen: Chosen) {
    const selected = tracks.find((t) => t.selected);
    const fetched = chosen.fetched ? tracks.filter((t) => this.isFetched(t)) : [];
    const track = fetched.find((t) => t.selected) ?? fetched.at(-1) ?? sameTrack(tracks, chosen);
    if (track) {
      if (track !== selected) await this.set(property, track.id);
      return;
    }
    // mpv chooses again only when it was told a number.
    await this.set(property, selected?.id ?? "no");
    await this.set(property, "auto");
  }

  /**
   * Takes the screen and the sound, and plays: from its beginning when it was at its end. With the
   * `settings` of another player, the quality and the subtitle timing are the video's own again.
   */
  async show(settings?: Settings) {
    this.hidden = false;
    // Before the seek that comes with the outputs, which starts the loading again.
    const limited = this.loadLimit !== null || this.opening;
    this.loadLimit = null;
    this.opening = false;
    if (limited) await this.set("cache-secs", this.secondsToLoad());
    const here = await this.position();
    const position = this.leftAtEnd ? 0 : here === undefined ? undefined : here + A_HAIR;
    if (settings && this.requested !== null) {
      await this.setProperties(settings);
      await this.set("sub-delay", 0);
      await this.set("vid", "auto");
      await this.chooseTracks(settings);
    }
    await this.setOutputs(this.initial.vo as string, this.initial.ao as string, position);
    await this.set("pause", false);
  }

  /** Undefined when no video is open. */
  private async position() {
    return (await this.command("get_property", "time-pos").catch(() => undefined)) as number | undefined;
  }

  /** Pauses, and gives back the screen and the sound. What was fetched is kept. */
  async hide() {
    // Asked before the seek that comes with the outputs, after which mpv may no longer say so.
    this.leftAtEnd = (await this.stoppedAt()) === "end";
    await this.set("pause", true);
    this.hidden = true;
    // What it said may no longer be true when it gets the screen again.
    await this.clearTexts();
    await this.setOutputs("null", "null");
    // The pause key may have been pressed until the window went.
    await this.set("pause", true);
  }

  /**
   * Changes the picture and sound outputs, and goes to `position`, by default where the video is.
   * With a new output, mpv may show the next keyframe, seconds further, before it seeks back to where it
   * was, and then stays there. A seek already waiting when the output changes prevents it, so both have to
   * reach mpv at once.
   */
  private async setOutputs(vo: string, ao: string, position?: number) {
    position ??= await this.position();
    const id = this.nextId++;
    const commands = [
      // No video is open yet otherwise.
      ...(position === undefined ? [] : [`no-osd seek ${position} absolute+exact`]),
      `no-osd set vo ${JSON.stringify(vo)}`,
      `no-osd set ao ${JSON.stringify(ao)}`,
      `script-message cast-done ${id}`,
    ];
    const done = this.reply(id, "set outputs");
    await Promise.all([
      this.command("keybind", OUTPUTS_KEY, commands.join("; ")),
      this.command("keypress", OUTPUTS_KEY),
      done,
    ]);
  }

  /** Whether there is a picture, on the screen or on mpv's null output. Not so when the screen could not be opened. */
  async hasPicture(): Promise<boolean> {
    return Boolean(await this.command("get_property", "current-vo").catch(() => null));
  }

  /**
   * Fetches nothing more until told to. Asked before a video is opened, or while it is opening, it holds
   * once the start of the video is fetched.
   */
  async holdLoading() {
    this.loadLimit = HELD;
    if (this.socket) await this.applyLoadLimit();
  }

  /** Fetches again, up to `limit` seconds ahead, by default as much as the player may hold. */
  async resumeLoading(limit: number | null = null) {
    this.loadLimit = limit;
    await this.applyLoadLimit();
  }

  /** How far ahead mpv may fetch now. */
  private secondsToLoad() {
    // mpv can seek in what it holds only from its second keyframe on. Until then, a seek would fetch the
    // beginning again, so the start of the video is fetched whatever is asked, without stopping.
    if (this.opening) return OPENING;
    return Math.min(this.loadLimit ?? (this.initial["cache-secs"] as number), this.paced);
  }

  /** Lets mpv fetch one more step, if it has done the one before. */
  private async pace(step: number) {
    if (!this.socket || this.opening || this.loadLimit === HELD) return;
    const [state, paused] = await Promise.all([
      this.command("get_property", "demuxer-cache-state") as Promise<CacheState>,
      this.command("get_property", "pause"),
    ]);
    const ahead = state["cache-duration"] ?? 0;
    const before = this.secondsToLoad();
    if (state["eof-cached"] || ahead < before - step) return;
    this.paced = Math.max(FULL_SPEED, Math.min(this.paced, ahead) + step);
    if (this.opening || this.secondsToLoad() <= before) return;
    // A player that plays reads again by itself, and a seek would be heard.
    if (paused && this.fullEntry !== this.currentEntry) await this.applyLoadLimit();
    else await this.set("cache-secs", this.secondsToLoad());
  }

  /** After a jump past what was fetched, or on a slow line, the pace starts again from what there is. */
  private slowDown(state: CacheState | undefined) {
    const { loadSpeed } = this.options;
    if (!loadSpeed || !state) return;
    const paced = Math.max(FULL_SPEED, (state["cache-duration"] ?? 0) + loadSpeed * PACE_EVERY);
    if (paced >= this.paced) return;
    this.paced = paced;
    this.set("cache-secs", this.secondsToLoad()).catch(() => {});
  }

  private async applyLoadLimit() {
    await Promise.all([
      this.set("cache-secs", this.secondsToLoad()),
      // A paused mpv starts reading again on a seek only. It fails when no video is open yet, which reads anyway.
      // Both are sent at once, so that nothing asked of the player meanwhile comes between them.
      !this.opening && this.loadLimit !== HELD && this.command("seek", A_HAIR, "relative+exact").catch(() => {}),
    ]);
  }

  /** Once the start of the video is fetched, does what was asked meanwhile. */
  private noteOpened(state: CacheState | undefined) {
    if (!this.opening || !state) return;
    if (!state["seekable-ranges"]?.length && !state["eof-cached"] && (state["cache-duration"] ?? 0) < OPENING - 1) return;
    this.opening = false;
    this.applyLoadLimit().catch(() => {});
  }

  async buffered(): Promise<Buffered> {
    const [state, position, length] = (await Promise.all(
      ["demuxer-cache-state", "time-pos", "duration"].map((n) => this.command("get_property", n).catch(() => null)),
    )) as [CacheState | null, number | null, number | null];
    // mpv may not tell of its last change before it stops reading.
    if (state) this.noteOpened(state);
    // A seek can leave several parts fetched: only the last one reaches the end.
    const lastStart = Math.max(...(state?.["seekable-ranges"] ?? []).map((range) => range.start));
    return {
      ahead: state?.["cache-duration"] ?? 0,
      toEnd: Boolean(state?.["eof-cached"]) && (position ?? 0) >= lastStart - 1,
      full: this.fullEntry !== null && this.fullEntry === this.currentEntry,
      length,
    };
  }

  async togglePause() {
    if (this.socket) await this.command("cycle", "pause");
  }
  async seek(seconds: number) {
    if (this.socket) await this.command("seek", seconds, "relative+exact");
  }

  /** Goes to the stream's next quality, and never to "no video". */
  async nextQuality() {
    const next = nextVideoTrack((await this.command("get_property", "track-list")) as VideoTrack[]);
    if (next) await this.set("vid", next.track.id);
    await this.message(next ? `Quality: ${next.label}` : "This stream has a single quality", 3);
  }

  async subtitleTracks(): Promise<SubtitleTrack[]> {
    return (await this.tracks()).filter((t) => t.type === "sub");
  }
  async selectSubtitle(id: number) {
    await this.set("sid", id);
    await this.set("sub-visibility", true);
  }
  async addSubtitle(path: string, title: string, language: string) {
    this.fetched.add(path);
    // "cached" selects the file when it was already added.
    await this.command("sub-add", path, "cached", title, language);
    await this.set("sub-visibility", true);
  }
  async message(text: string, seconds: number) {
    this.said = { text, until: Date.now() + seconds * 1000 };
    await this.write();
  }

  /** Shows the name of the video for a few seconds, from when it plays. */
  async showName(name: string) {
    this.nameToShow = name;
    if (this.playing) await this.writeName();
  }

  private async writeName() {
    if (this.nameToShow === null) return;
    this.name = { text: this.nameToShow, until: Date.now() + NAME_SHOWS * 1000 };
    this.nameToShow = null;
    await this.write();
  }

  private async clearTexts() {
    this.nameToShow = this.name = this.said = null;
    await this.write();
  }

  /** mpv shows one text at a time: a message goes under the name, and stays alone after it. */
  private async write() {
    clearTimeout(this.nextWrite);
    if (!this.socket) return;
    const now = Date.now();
    const shown = [this.name, this.said].filter((t) => t !== null && t.until > now) as Shown[];
    const left = shown.map(({ until }) => until - now);
    if (shown.length > 1) this.nextWrite = setTimeout(() => this.write().catch(() => {}), Math.min(...left));
    await this.command("show-text", shown.map(({ text }) => text).join("\n"), Math.max(0, ...left));
  }

  /** Resolves once mpv has exited. */
  async close() {
    this.closed = true;
    this.proc?.kill();
    await this.exitOrKill();
    rmSync(this.socketPath, { force: true });
  }

  /** Waits for an mpv that is going, and kills it if it hangs. Gives its exit code, unless it was killed. */
  private exitOrKill() {
    return (this.exiting ??= this.waitOrKill());
  }

  private async waitOrKill() {
    const { proc } = this;
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      proc?.kill("SIGKILL");
    }, EXITS_WITHIN * 1000);
    const code = await proc?.exited;
    clearTimeout(timer);
    return killed ? "killed" : code;
  }

  /** Whether the owner closed mpv, with a key or its window. Not so when it runs, crashed or was told to close. */
  async closedByOwner(): Promise<boolean> {
    // mpv tells that it quits after what fails because of it: let it come.
    await this.command("get_property", "pid").catch(() => {});
    if (!this.quitting || this.closed) return false;
    const exit = await this.exitOrKill();
    return exit === 0 || exit === "killed";
  }

  private set(name: string, value: unknown) {
    return this.command("set_property", name, value);
  }

  private command(...command: unknown[]): Promise<unknown> {
    if (!this.socket) return Promise.reject(new Error("mpv is not running"));
    const what = command.slice(0, 2).join(" ").trim();
    // Each command of a series would wait as long again.
    if (this.hangs) return Promise.reject(new Error(`mpv ${what}: ${NO_ANSWER}`));
    const request_id = this.nextId++;
    const reply = this.reply(request_id, what);
    this.socket.write(JSON.stringify({ command, request_id }) + "\n");
    return reply;
  }

  private reply(id: number, what: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Error("mpv is not running"));
      const timer = setTimeout(() => {
        this.hangs = true;
        // Whatever it says to this, once it can, tells that it no longer hangs.
        this.socket?.write(JSON.stringify({ command: ["get_property", "pid"] }) + "\n");
        this.settleReply(id, { error: NO_ANSWER });
      }, ANSWERS_WITHIN * 1000);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.error === "success") resolve(m.data);
        else reject(new Error(`mpv ${what}: ${m.error}`));
      });
    });
  }

  private settleReply(id: number, m: Message) {
    this.pending.get(id)?.(m);
    this.pending.delete(id);
  }

  private waitFor(id: number): Promise<Outcome> {
    const known = this.outcomes.get(id);
    if (known) return Promise.resolve(known);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, { ok: false, error: "timed out while loading" }), 45_000);
      this.waiters.set(id, (o) => {
        clearTimeout(timer);
        resolve(o);
      });
    });
  }

  private settle(id: number, outcome: Outcome) {
    if (this.outcomes.has(id)) return;
    this.outcomes.set(id, outcome);
    this.waiters.get(id)?.(outcome);
    this.waiters.delete(id);
  }

  private onMessage(m: Message) {
    this.hangs = false;
    if (m.event === "start-file" || m.event === "seek") {
      this.startedAt = null;
      this.playing = false;
    }
    // mpv tells of its change too late when the line is fast.
    if (m.event === "seek" && this.options.loadSpeed) {
      this.command("get_property", "demuxer-cache-state").then((state) => this.slowDown(state as CacheState), () => {});
    }
    if (m.event === "start-file") {
      this.currentEntry = m.playlist_entry_id ?? 0;
      this.httpError = null;
      this.brokeOff = false;
    } else if (m.event === "log-message") this.noteLog(m.text ?? "");
    else if (m.event === "playback-restart") {
      this.playing = true;
      this.noteStart().catch(() => {});
      this.writeName().catch(() => {});
    } else if (m.event === "file-loaded") this.settle(this.currentEntry, { ok: true });
    else if (m.event === "client-message" && m.args?.[0] === "cast-subtitles") this.onSubtitleKey();
    else if (m.event === "client-message" && m.args?.[0] === "cast-next") this.onNextKey();
    else if (m.event === "client-message" && m.args?.[0] === "cast-previous") this.onPreviousKey();
    else if (m.event === "client-message" && m.args?.[0] === "cast-done") this.settleReply(Number(m.args[1]), { error: "success" });
    else if (m.event === "client-message" && m.args?.[0] === "cast-quality") this.nextQuality().catch(console.error);
    else if (m.event === "property-change" && m.name === "demuxer-cache-state") {
      this.limitBuffer(m.data as CacheState | undefined);
      this.noteOpened(m.data as CacheState | undefined);
      this.slowDown(m.data as CacheState | undefined);
    } else if (m.event === "property-change" && m.name === "paused-for-cache" && m.data) this.chooseWait().catch(() => {});
    else if (m.event === "property-change" && m.name === "eof-reached") this.noteStop(Boolean(m.data)).catch(() => {});
    else if (m.event === "end-file") {
      const id = m.playlist_entry_id ?? 0;
      if (m.reason === "quit") this.quitting = true;
      const played = id === this.requested && this.outcomes.get(id)?.ok;
      this.settle(id, { ok: false, error: m.file_error ?? m.reason ?? "stopped" });
      if (played && (m.reason === "eof" || m.reason === "error")) this.onEnded();
    } else if (!m.event && m.request_id) this.settleReply(m.request_id, m);
  }

  private noteLog(text: string) {
    this.httpError = text.match(/HTTP error \d+/i)?.[0] ?? this.httpError;
    const seconds = Number(text.match(/Will reconnect at .* in (\d+) second/)?.[1] ?? 0);
    if (seconds <= WAIT_AT_MOST || !this.httpError?.endsWith("429")) return;
    const error = `the site got too many requests, and refuses more for ${Math.ceil(seconds / 60)} min`;
    this.httpError = error;
    // An episode already open goes on with what was fetched, then waits.
    if (!this.outcomes.has(this.currentEntry)) this.settle(this.currentEntry, { ok: false, error });
    else if (!this.hidden) this.message(`Loading has stopped: ${error}`, 8).catch(() => {});
  }

  /** Where the video has stopped for lack of anything to play; null while it has not. */
  private async stoppedAt(): Promise<"end" | "break" | null> {
    const [atEnd, position, length] = await Promise.all(
      ["eof-reached", "time-pos", "duration"].map((n) => this.command("get_property", n).catch(() => null)),
    );
    if (!atEnd) return null;
    const known = typeof position === "number" && typeof length === "number";
    return known && length - position > END_WITHIN ? "break" : "end";
  }

  private async noteStop(stopped: boolean) {
    if (!stopped) {
      // It moves again: the message would stay over the picture.
      if (this.brokeOff) await this.message("", 0);
      this.brokeOff = false;
      return;
    }
    const entry = this.requested;
    const where = await this.stoppedAt();
    if (!where || entry === null || entry !== this.requested) return;
    if (where === "end") return this.onEnded();
    this.brokeOff = true;
    this.onBrokeOff(this.httpError);
  }

  private async noteStart() {
    this.startedAt = (await this.command("get_property", "time-pos")) as number;
  }

  /** The video ran short: is it a stall, or is it only starting? */
  private async chooseWait() {
    const position = (await this.command("get_property", "time-pos")) as number;
    const stalled = this.startedAt !== null && position - this.startedAt > STARTED_AFTER;
    await this.set("cache-pause-wait", stalled ? WAIT_AFTER_STALL : WAIT_AT_START);
  }

  private limitBuffer(state: CacheState | undefined) {
    const share = memoryShare(this.options.bufferBytes);
    if (this.fullEntry === this.currentEntry || (state?.["file-cache-bytes"] ?? 0) < share.file) return;
    this.fullEntry = this.currentEntry;
    // Until the end of this video alone: the next one gets a file of its own.
    const limits = { "cache-on-disk": false, "demuxer-max-bytes": share.ahead, "demuxer-max-back-bytes": share.back };
    for (const [name, value] of Object.entries(limits)) this.set(`file-local-options/${name}`, value).catch(console.error);
  }

  private ensureRunning(): Promise<void> {
    if (this.closed || this.quitting) return Promise.reject(new Error("mpv was closed"));
    // The socket is there before mpv is ready.
    if (this.socket && !this.starting) return Promise.resolve();
    this.starting ??= this.launch().finally(() => (this.starting = null));
    return this.starting;
  }

  private async launch() {
    rmSync(this.socketPath, { force: true });
    const { bufferBytes, bufferDirectory, extraArgs = [] } = this.options;
    const bufferArgs = [
      // Holds as such when mpv cannot write its file, and falls back to memory.
      `--demuxer-max-bytes=${bufferBytes}`,
      ...(bufferDirectory ? [`--demuxer-cache-dir=${bufferDirectory}`] : []),
    ];
    const proc = Bun.spawn(["mpv", ...MPV_ARGS, ...bufferArgs, `--input-ipc-server=${this.socketPath}`, ...extraArgs], {
      env: { ...process.env, ...displayFor(process.env) },
      stdout: "inherit",
      stderr: "inherit",
    });
    this.proc = proc;
    for (let i = 0; i < 100 && !existsSync(this.socketPath); i++) {
      if (proc.exitCode !== null || proc.signalCode) throw new Error(`mpv exited with ${proc.signalCode ?? `code ${proc.exitCode}`}`);
      await Bun.sleep(100);
    }
    const socket = connect(this.socketPath);
    await new Promise<void>((resolve, reject) => socket.once("connect", resolve).once("error", reject));

    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line) this.onMessage(JSON.parse(line));
    });
    socket.on("error", () => {});
    socket.on("close", () => this.reset());
    this.socket = socket;
    for (const name of ["vo", "ao"]) this.initial[name] = await this.command("get_property_string", name);
    for (const name of ["cache-secs", "alang", "slang", "stream-lavf-o"]) this.initial[name] = await this.command("get_property", name);
    await this.command("observe_property", 1, "demuxer-cache-state");
    await this.command("observe_property", 2, "paused-for-cache");
    await this.command("observe_property", 3, "eof-reached");
    await this.command("request_log_messages", "warn");
    const { loadSpeed } = this.options;
    if (loadSpeed) this.pacer = setInterval(() => this.pace(loadSpeed * PACE_EVERY).catch(() => {}), PACE_EVERY * 1000);
    // No video is open yet, so nothing has shown.
    if (this.hidden) await this.hide();
    if (this.loadLimit !== null) await this.set("cache-secs", this.loadLimit);
    await this.command("keybind", SUBTITLE_KEY, "script-message cast-subtitles");
    await this.command("keybind", NEXT_KEY, "script-message cast-next");
    await this.command("keybind", PREVIOUS_KEY, "script-message cast-previous");
    await this.command("keybind", QUALITY_KEY, "script-message cast-quality");
  }

  /** mpv was closed. */
  private reset() {
    this.socket = null;
    this.quitting = true;
    this.playing = false;
    clearTimeout(this.nextWrite);
    clearInterval(this.pacer);
    for (const reply of this.pending.values()) reply({ error: "mpv was closed" });
    for (const done of this.waiters.values()) done({ ok: false, error: "mpv was closed" });
    this.pending.clear();
    this.waiters.clear();
    rmSync(this.socketPath, { force: true });
    // One that its owner quit can hang before it releases the screen.
    this.exitOrKill();
    this.onClosed();
  }
}
