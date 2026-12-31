import { existsSync, readdirSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";

type Outcome = { ok: true } | { ok: false; error: string };
type Message = {
  request_id?: number;
  error?: string;
  data?: unknown;
  event?: string;
  playlist_entry_id?: number;
  reason?: string;
  file_error?: string;
  args?: string[];
};

export type SubtitleTrack = { id: number; type: string; lang?: string; title?: string; selected: boolean };

// mpv's own j cycles through the loaded subtitles; this one fetches some.
const SUBTITLE_KEY = "Alt+j";
// mpv's own _ also cycles to "no video", which closes the window and leaves no way back.
const QUALITY_KEY = "_";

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
  /** Called each time the player opens it, as the user can go back and forth in the playlist. */
  onLoaded?: () => void;
};

const MPV_ARGS = [
  "--idle=yes",
  "--force-window=no",
  "--fullscreen",
  "--hwdec=auto-safe",
  // The Pi 4 decodes H.264 in hardware up to 1080p, but not VP9 or AV1.
  "--ytdl-format=bestvideo[height<=1080][vcodec^=avc1]+bestaudio/best[height<=1080]/best",
];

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

/** One long-lived mpv, driven over its JSON IPC socket and restarted if it was closed. */
export class Player {
  private socket: Socket | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<number, (m: Message) => void>();
  private outcomes = new Map<number, Outcome>();
  private waiters = new Map<number, (o: Outcome) => void>();
  private currentEntry = 0;
  private onLoaded = new Map<number, () => void>();
  private proc: Bun.Subprocess | null = null;

  /** Called when the subtitle key is pressed in the player's window. */
  onSubtitleKey = () => {};

  constructor(private socketPath: string, private ytdlSubtitles: string, private extraArgs: string[] = []) {}

  async play(req: PlayRequest): Promise<Outcome> {
    await this.ensureRunning();
    const { "User-Agent": userAgent = "", Referer: referrer = "", ...others } = req.headers ?? {};
    await this.set("user-agent", userAgent || "mpv");
    await this.set("referrer", referrer);
    await this.set("http-header-fields", Object.entries(others).map(([k, v]) => `${k}: ${v}`));
    await this.set("ytdl", req.resolvePage);
    // yt-dlp's subtitles are listed but stay hidden until asked for.
    await this.set("ytdl-raw-options", { "write-subs": "", "write-auto-subs": "", "sub-langs": this.ytdlSubtitles });
    await this.set("sid", req.resolvePage ? "no" : "auto");
    await this.set("sub-delay", 0);
    await this.set("force-media-title", req.title ?? "");
    await this.set("start", req.start ? String(Math.floor(req.start)) : "none");
    await this.set("pause", false);
    const { playlist_entry_id: id } = (await this.command("loadfile", req.url, "replace")) as {
      playlist_entry_id: number;
    };
    this.onLoaded.clear();
    if (req.onLoaded) this.onLoaded.set(id, req.onLoaded);
    return this.waitFor(id);
  }

  /** Adds a stream after the ones in the playlist. Its options are its own, not those of the video playing. */
  async append(req: Omit<PlayRequest, "resolvePage" | "start">) {
    const { "User-Agent": userAgent = "", Referer: referrer = "", ...others } = req.headers ?? {};
    const { playlist_entry_id: id } = (await this.command("loadfile", req.url, "append", -1, {
      "user-agent": userAgent || "mpv",
      referrer,
      "http-header-fields": Object.entries(others).map(([k, v]) => `${k}: ${v}`.replace(/[\\,]/g, "\\$&")).join(","),
      ytdl: "no",
      sid: "auto",
      "sub-delay": "0",
      "force-media-title": req.title ?? "",
      start: "none",
    })) as { playlist_entry_id: number };
    if (req.onLoaded) this.onLoaded.set(id, req.onLoaded);
  }

  async status() {
    if (!this.socket) return { state: "idle" as const };
    const [idle, paused, title, position, duration] = await Promise.all(
      ["idle-active", "pause", "media-title", "time-pos", "duration"].map((n) =>
        this.command("get_property", n).catch(() => null),
      ),
    );
    if (idle) return { state: "idle" as const };
    return { state: paused ? ("paused" as const) : ("playing" as const), title, position, duration };
  }

  async togglePause() {
    if (this.socket) await this.command("cycle", "pause");
  }
  async seek(seconds: number) {
    if (this.socket) await this.command("seek", seconds, "relative+exact");
  }
  async stop() {
    if (this.socket) await this.command("stop");
  }

  /** Goes to the stream's next quality, and never to "no video". */
  async nextQuality() {
    const next = nextVideoTrack((await this.command("get_property", "track-list")) as VideoTrack[]);
    if (next) await this.set("vid", next.track.id);
    await this.message(next ? `Quality: ${next.label}` : "This stream has a single quality", 3);
  }

  async subtitleTracks(): Promise<SubtitleTrack[]> {
    const tracks = (await this.command("get_property", "track-list")) as SubtitleTrack[];
    return tracks.filter((t) => t.type === "sub");
  }
  async selectSubtitle(id: number) {
    await this.set("sid", id);
    await this.set("sub-visibility", true);
  }
  async addSubtitle(path: string, title: string, language: string) {
    await this.command("sub-add", path, "select", title, language);
    await this.set("sub-visibility", true);
  }
  async message(text: string, seconds: number) {
    if (this.socket) await this.command("show-text", text, seconds * 1000);
  }

  close() {
    this.proc?.kill();
  }

  private set(name: string, value: unknown) {
    return this.command("set_property", name, value);
  }

  private command(...command: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Error("mpv is not running"));
      const request_id = this.nextId++;
      this.pending.set(request_id, (m) =>
        m.error === "success" ? resolve(m.data) : reject(new Error(`mpv ${command.slice(0, 2).join(" ")}: ${m.error}`)),
      );
      this.socket.write(JSON.stringify({ command, request_id }) + "\n");
    });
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
    if (m.event === "start-file") this.currentEntry = m.playlist_entry_id ?? 0;
    else if (m.event === "file-loaded") {
      this.onLoaded.get(this.currentEntry)?.();
      this.settle(this.currentEntry, { ok: true });
    }
    else if (m.event === "client-message" && m.args?.[0] === "cast-subtitles") this.onSubtitleKey();
    else if (m.event === "client-message" && m.args?.[0] === "cast-quality") this.nextQuality().catch(console.error);
    else if (m.event === "end-file") {
      this.settle(m.playlist_entry_id ?? 0, { ok: false, error: m.file_error ?? m.reason ?? "stopped" });
    } else if (!m.event && m.request_id) {
      this.pending.get(m.request_id)?.(m);
      this.pending.delete(m.request_id);
    }
  }

  private ensureRunning(): Promise<void> {
    if (this.socket) return Promise.resolve();
    this.starting ??= this.launch().finally(() => (this.starting = null));
    return this.starting;
  }

  private async launch() {
    rmSync(this.socketPath, { force: true });
    const proc = Bun.spawn(["mpv", ...MPV_ARGS, `--input-ipc-server=${this.socketPath}`, ...this.extraArgs], {
      env: { ...process.env, ...displayFor(process.env) },
      stdout: "inherit",
      stderr: "inherit",
    });
    this.proc = proc;
    for (let i = 0; i < 100 && !existsSync(this.socketPath); i++) {
      if (proc.exitCode !== null) throw new Error(`mpv exited with code ${proc.exitCode}`);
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
    await this.command("keybind", SUBTITLE_KEY, "script-message cast-subtitles");
    await this.command("keybind", QUALITY_KEY, "script-message cast-quality");
  }

  /** mpv was closed: a new one numbers its entries from scratch. */
  private reset() {
    this.socket = null;
    for (const reply of this.pending.values()) reply({ error: "mpv was closed" });
    for (const done of this.waiters.values()) done({ ok: false, error: "mpv was closed" });
    this.pending.clear();
    this.waiters.clear();
    this.outcomes.clear();
    this.onLoaded.clear();
  }
}
