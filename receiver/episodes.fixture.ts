import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlayersOptions } from "./players.ts";

type EpisodeOptions = {
  /** 1.6 MB per second instead of 120 KB. */
  heavy?: boolean;
  /** How many video tracks it has. */
  qualities?: number;
  /** The language of each audio track. */
  audio?: string[];
  /** The language of each subtitle track. */
  subtitles?: string[];
};

/** Ten lines of dialogue, which fit an episode of 30 seconds. */
export function dialogue(line = "What is that?") {
  const at = (s: number) => `00:00:${String(s).padStart(2, "0")},000`;
  return Array.from({ length: 10 }, (_, i) => `${i + 1}\n${at(i * 3)} --> ${at(i * 3 + 2)}\n${line}\n`).join("\n");
}

/** A picture and sound of `seconds`. The first audio track and the first subtitles are the default ones. */
function makeEpisode(path: string, seconds: number, options: EpisodeOptions) {
  const { heavy = false, qualities = 1, audio = ["und"], subtitles = [] } = options;
  const lines = `${path}.srt`;
  if (subtitles.length) writeFileSync(lines, dialogue());
  const tracks = [
    ...audio.flatMap((language, i) => ["-map", "1:a", `-metadata:s:a:${i}`, `language=${language}`]),
    ...subtitles.flatMap((language, i) => ["-map", "2:s", `-metadata:s:s:${i}`, `language=${language}`]),
    ...(subtitles.length ? ["-c:s", "srt", "-disposition:a:0", "default", "-disposition:s:0", "default"] : []),
  ];
  const sound = heavy ? ["-ac", "8", "-c:a", "pcm_s32le"] : ["-ac", "1", "-c:a", "pcm_s16le"];
  // As many sites serve it: it starts at 1024/48000 s, which mpv tells rounded down, as 0.021333.
  if (path.endsWith(".mp4")) sound.splice(0, Infinity, "-ac", "1", "-c:a", "aac", "-output_ts_offset", "0.0213334", "-movflags", "+faststart");
  if (path.endsWith(".m3u8")) sound.splice(0, Infinity, "-c:a", "aac", "-hls_time", "4", "-hls_playlist_type", "vod");
  if (path.endsWith(".mpd")) {
    const names = ["-init_seg_name", "init-$RepresentationID$.webm", "-media_seg_name", "$RepresentationID$-$Number$.webm"];
    sound.splice(0, Infinity, "-c:a", "aac", "-seg_duration", "4", ...names);
  }
  const made = Bun.spawnSync([
    "ffmpeg", "-v", "error",
    "-f", "lavfi", "-i", "testsrc2=s=320x180:r=25",
    "-f", "lavfi", "-i", "anoisesrc=r=48000",
    ...(subtitles.length ? ["-i", lines] : []),
    ...Array(qualities).fill(["-map", "0:v"]).flat(), ...tracks,
    "-t", String(seconds), "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "200k", ...sound, path,
  ]);
  if (!made.success) throw new Error(`ffmpeg: ${made.stderr}`);
}

/** A local server of test episodes, which can be slow, and which logs what it is asked. */
export class EpisodeServer {
  /** In bytes per second; 0 sends nothing more. */
  rate = Infinity;
  /** By path, when not the same as the others. */
  readonly rates = new Map<string, number>();
  /** The paths answered by a 403. */
  readonly refused = new Set<string>();
  /** How many more segments of playlists are sent before a 429, which asks to wait `seconds`, and is lifted then. */
  tooMany: { after: number; seconds: number } | null = null;
  /** By path, the bytes after which the connection is cut and the rest is refused, as when a link expires. */
  readonly expiresAt = new Map<string, number>();
  /** `again`: from a byte it had already sent. */
  readonly requests: { path: string; from: number; again: boolean }[] = [];
  /** By path, the end of what was sent. */
  private reached = new Map<string, number>();
  /** Bytes sent, by path. */
  readonly sent: Record<string, number> = {};
  readonly directory = mkdtempSync(join(tmpdir(), "streaming-cast-test-"));
  private server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: (req) => this.answer(req) });

  /** The address of a new episode, and its size in bytes. */
  add(name: string, seconds: number, options: EpisodeOptions = {}) {
    const file = join(this.directory, name);
    makeEpisode(file, seconds, options);
    return { path: `/${name}`, url: `${this.server.url}${name}`, size: Bun.file(file).size };
  }

  /** Starts over with what it was asked, and what it had sent. */
  forget() {
    this.requests.length = 0;
    // What is still being sent goes on in the former one.
    this.reached = new Map();
  }

  close() {
    this.server.stop(true);
    rmSync(this.directory, { recursive: true, force: true });
  }

  private async answer(req: Request) {
    const { pathname: path } = new URL(req.url);
    const file = Bun.file(this.directory + path);
    if (!(await file.exists())) return new Response(null, { status: 404 });
    const range = req.headers.get("range");
    let at = Number(range?.match(/bytes=(\d+)/)?.[1] ?? 0);
    const { reached } = this;
    this.requests.push({ path, from: at, again: at < (reached.get(path) ?? 0) });
    if (this.refused.has(path)) return new Response(null, { status: 403 });
    const { tooMany } = this;
    if (tooMany && path.endsWith(".ts") && tooMany.after-- <= 0) {
      if (tooMany.after === -1) setTimeout(() => this.tooMany === tooMany && (this.tooMany = null), tooMany.seconds * 1000 - 200);
      return new Response(null, { status: 429, headers: { "retry-after": String(tooMany.seconds) } });
    }
    const body = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          if (at >= (this.expiresAt.get(path) ?? Infinity)) this.refused.add(path);
          if (at >= file.size || this.refused.has(path)) return controller.close();
          const rate = () => this.rates.get(path) ?? this.rate;
          while (rate() === 0 && !req.signal.aborted) await Bun.sleep(20);
          if (req.signal.aborted) return;
          const chunk = await file.slice(at, at + 65_536).bytes();
          if (rate() !== Infinity) await Bun.sleep((chunk.length / rate()) * 1000);
          at += chunk.length;
          this.sent[path] = (this.sent[path] ?? 0) + chunk.length;
          reached.set(path, Math.max(at, reached.get(path) ?? 0));
          controller.enqueue(chunk);
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, {
      status: range ? 206 : 200,
      headers: {
        "content-type": "video/x-matroska",
        "accept-ranges": "bytes",
        "content-length": String(file.size - at),
        ...(range && { "content-range": `bytes ${at}-${file.size - 1}/${file.size}` }),
      },
    });
  }
}

/** Waits until `check` holds, and fails after `seconds`. */
export async function until(what: string, check: () => unknown, seconds = 10) {
  const end = Date.now() + seconds * 1000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Waited ${seconds} s for: ${what}`);
    await Bun.sleep(50);
  }
}

/** Waits until `value` has not changed for a second. */
export async function settled(value: () => number, seconds = 15): Promise<number> {
  let last = value();
  let since = Date.now();
  await until("nothing more to change", () => {
    if (value() !== last) [last, since] = [value(), Date.now()];
    return Date.now() - since > 1000;
  }, seconds);
  return last;
}

/** The pids of the mpv that run with `directory` among their options. */
export function mpvRunning(directory: string): number[] {
  return readdirSync("/proc").map(Number).filter((pid) => {
    if (!pid) return false;
    try {
      const [name, ...args] = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      return /mpv/.test(name!) && args.some((arg) => arg.includes(directory));
    } catch {
      return false; // It has just exited.
    }
  });
}

/** mpv with no picture and no sound. */
export const NO_OUTPUT = ["--no-config", "--really-quiet", "--vo=null", "--ao=null"];

/** The options of a player, or of several: `own` are those a test sets itself. */
export const playerOptions = (bufferDirectory: string, own: Partial<PlayersOptions> = {}): PlayersOptions => ({
  ytdlSubtitles: "en",
  extraArgs: NO_OUTPUT,
  bufferBytes: 1024 ** 3,
  bufferDirectory,
  episodesAhead: 0,
  comfortable: { from: 300, under: 120 },
  ...own,
});

type Status = { state: string; title?: unknown; position?: unknown };
/** Waits until the video of this title plays, by the status of the players. */
export const playing = (players: { status: () => Promise<Status> }, title: string, seconds?: number) =>
  until(`${title} to play`, async () => {
    const status = await players.status();
    return status.state === "playing" && status.title === title && Number(status.position) > 0.2;
  }, seconds);

/** Sends a command to the mpv listening on `socketPath`, as its window or its owner would. */
export function askMpv(socketPath: string, ...command: unknown[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let answers = "";
    const socket = connect(socketPath, () => socket.write(JSON.stringify({ command, request_id: 1 }) + "\n"));
    socket.setEncoding("utf8").on("error", reject).on("close", () => reject(new Error("mpv was closed")));
    socket.on("data", (chunk) => {
      answers += chunk;
      const answer = answers.split("\n").slice(0, -1).map((line) => JSON.parse(line)).find((m) => m.request_id === 1);
      if (!answer) return;
      if (answer.error === "success") resolve(answer.data);
      else reject(new Error(answer.error));
      socket.end();
    });
  });
}

/** Asks the player on screen, the one that moves: it is not found while paused. */
export async function askPlaying(sockets: string, ...command: unknown[]) {
  for (const name of readdirSync(sockets).filter((n) => n.endsWith(".sock"))) {
    const socket = join(sockets, name);
    // A hidden one that starts is not paused yet, but has no video. One that closes does not answer.
    const moving = await Promise.all(["pause", "time-pos"].map((p) => askMpv(socket, "get_property", p).catch(() => null)));
    if (moving[0] === false && moving[1] !== null) return askMpv(socket, ...command);
  }
  throw new Error("No player on screen");
}
