import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { episodeFromUrl, nextEpisodeUrls, type PageInfo } from "./identify.ts";
import { Player, type PlayRequest } from "./player.ts";
import { subtitleLanguage } from "./languages.ts";
import { pickBest, probe, sameLength, sameSource, type Probe, type RemoteFile } from "./probe.ts";
import { Subtitles } from "./subtitles.ts";

type CastRequest = {
  pageUrl: string;
  title?: string;
  position?: number;
  /** Length of the video on screen, in seconds. */
  duration?: number | null;
  source?: string;
  /** The page's own player is using DRM keys. */
  encrypted?: boolean;
  candidates?: RemoteFile[];
  /** Subtitle files the page loaded. */
  subtitles?: RemoteFile[];
  page?: PageInfo;
};

/** An episode the extension found by opening `wanted`, for the playlist `queue`. */
type QueueRequest = CastRequest & { queue: string; wanted: string };

const EPISODES_AHEAD = 4;

const env = process.env;
const configDir = env.CAST_CONFIG_DIR ?? join(homedir(), ".config/streaming-cast");
const captureDir = env.CAST_CAPTURE_DIR ?? join(import.meta.dir, "../captures");
const token = loadToken();
const language = subtitleLanguage(env.CAST_SUB_LANG ?? "en");
const player = new Player(
  join(env.XDG_RUNTIME_DIR ?? tmpdir(), `streaming-cast-${process.pid}.sock`),
  language.ytdl,
  env.CAST_MPV_ARGS?.split(" ").filter(Boolean),
);
const subtitleDir = mkdtempSync(join(tmpdir(), "streaming-cast-"));
const subtitles = new Subtitles(player, {
  language,
  directory: subtitleDir,
  python: env.CAST_PYTHON ?? join(import.meta.dir, "../.venv/bin/python"),
  accountFile: join(configDir, "opensubtitles.json"),
});
player.onSubtitleKey = () => {
  subtitles.next().then((r) => console.log("subtitles:", JSON.stringify(r)), console.error);
};

function loadToken(): string {
  const file = join(configDir, "token");
  if (!existsSync(file)) {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(file, randomBytes(16).toString("hex") + "\n", { mode: 0o600 });
  }
  return readFileSync(file, "utf8").trim();
}

const isWeb = (url: unknown): url is string => typeof url === "string" && /^https?:\/\//i.test(url);
const isYouTube = (url: string) => /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname);

const useSubtitlesOf = (req: CastRequest) => () => {
  const files = (req.subtitles ?? []).filter((f) => isWeb(f.url));
  subtitles
    .reset({ page: { title: req.title, ...req.page, url: req.pageUrl }, files, duration: req.duration })
    .catch(console.error);
};

async function cast(req: CastRequest) {
  const play = (request: PlayRequest) => player.play({ ...request, onLoaded: useSubtitlesOf(req) });

  if (!isWeb(req.pageUrl)) return { ok: false, error: "This tab is not a web page" };
  const pageRequest = { url: req.pageUrl, title: req.title, start: req.position, resolvePage: true };
  if (isYouTube(req.pageUrl)) return { via: "yt-dlp", ...(await play(pageRequest)) };

  const candidates = (req.candidates ?? []).filter((c) => isWeb(c.url));
  const probes = await Promise.all(candidates.map((c) => probe(c)));
  const best = pickBest(probes, req);
  if (best) {
    const { headers } = candidates.find((c) => c.url === best.url)!;
    const start = best.live ? undefined : req.position;
    const played = await play({ url: best.url, headers, title: req.title, start, resolvePage: false });
    return { via: best.kind, url: best.url, ...played, probes };
  }
  if (req.encrypted || probes.some((p) => p.drm)) {
    return { ok: false, error: "This video is DRM-protected, so it cannot be cast", probes };
  }
  const played = await play(pageRequest);
  if (!played.ok) return { ok: false, error: explain(probes, played.error), probes };
  // yt-dlp picks a video by itself: make sure it is the one on screen.
  const { duration } = await player.status();
  if (req.duration && typeof duration === "number" && !sameLength(duration, req.duration)) {
    await player.stop();
    return { ok: false, error: "Only another video of this page could be read", probes };
  }
  return { via: "yt-dlp", ...played, probes };
}

/** The episodes that follow the one cast. `minimum` is the length, in seconds, under which a video is an ad. */
let queue: { id: string; minimum: number; first?: Probe; streams: Set<string>; left: number } | null = null;

/** Tells the extension where to look for the next episodes, when the page's address names one. */
async function startQueue(req: CastRequest, first?: Probe) {
  const next = nextEpisodeUrls(req.pageUrl);
  if (!next.length) return undefined;
  const duration = req.duration || (await player.status()).duration;
  const minimum = typeof duration === "number" && duration > 0 ? duration / 2 : 180;
  queue = { id: crypto.randomUUID(), minimum, first, streams: new Set(first ? [first.url] : []), left: EPISODES_AHEAD };
  return { id: queue.id, minimum, next };
}

async function addToQueue(req: QueueRequest) {
  // Skipping an episode would be worse than stopping there.
  const refuse = (error: string) => ({ ok: false, error, next: [] });
  // The episode does not exist: the extension tries the start of the next season.
  const missing = (error: string) => ({ ok: false, error });
  const current = queue;
  if (!current || current.id !== req.queue) return refuse("Another video was cast since");
  // A site can answer an episode that does not exist with another one.
  const [wanted, shown] = [episodeFromUrl(req.wanted), episodeFromUrl(req.pageUrl)];
  if (!wanted) return refuse("Not the address of an episode");
  if (shown && (shown.season !== wanted.season || shown.number !== wanted.number)) return missing("The site opened another episode");

  const candidates = (req.candidates ?? []).filter((c) => isWeb(c.url));
  const best = pickBest(await Promise.all(candidates.map((c) => probe(c))), req);
  if (!best || best.live) return refuse("No stream to play");
  const length = best.duration ?? req.duration;
  if (!length || length < current.minimum) return refuse("Only a short video, probably an ad");
  if (current.first && !sameSource(current.first, best)) return refuse("Another source than the one cast: format or audio language differs");
  if (current.streams.has(best.url)) return missing("Same stream as another episode");

  if (queue !== current || (await player.status()).state === "idle") return refuse("The player was stopped");
  current.streams.add(best.url);
  current.left--;
  const { headers } = candidates.find((c) => c.url === best.url)!;
  await player.append({ url: best.url, headers, title: req.title, onLoaded: useSubtitlesOf(req) });
  return { ok: true, url: best.url, next: current.left > 0 ? nextEpisodeUrls(req.wanted) : [] };
}

function explain(probes: Probe[], fallbackError: string): string {
  if (!probes.length) return `No stream seen in this tab, and yt-dlp could not read the page (${fallbackError})`;
  const refused = probes.map((p) => p.error ?? p.status ?? "no answer").filter((s) => typeof s === "string" || s >= 400);
  return refused.length
    ? `Streams found, but refused outside the browser (${[...new Set(refused)].join(", ")})`
    : "Streams found, but none is the video on screen";
}

function saveCapture(body: { session: string; entries: unknown[] }) {
  const name = String(body.session).replace(/[^\w.-]/g, "_").slice(0, 100);
  mkdirSync(captureDir, { recursive: true });
  appendFileSync(join(captureDir, `${name}.jsonl`), body.entries.map((e) => JSON.stringify(e) + "\n").join(""), {
    mode: 0o600,
  });
  return { ok: true };
}

const routes: Record<string, (body: any) => unknown> = {
  "/cast": async (request) => {
    queue = null;
    const result = await cast(request);
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) return result;
    const first = "url" in result ? result.probes.find((p) => p.url === result.url) : undefined;
    return { ...result, queue: await startQueue(request, first) };
  },
  "/queue": async (request) => {
    const result = await addToQueue(request);
    console.log("next episode:", request.wanted, JSON.stringify(result));
    return result;
  },
  "/capture": saveCapture,
  "/status": async () => ({ ok: true, ...(await player.status()), guess: subtitles.guess() }),
  "/pause": async () => (await player.togglePause(), { ok: true }),
  "/seek": async (b) => (await player.seek(Number(b.seconds) || 0), { ok: true }),
  "/subtitles": (b) => subtitles.next(typeof b.title === "string" ? b.title.trim() : undefined),
  "/stop": async () => ((queue = null), await player.stop(), { ok: true }),
};

// The browser stops an extension that waits over 30 s for an answer, so a slow one is fetched in several calls.
const ANSWER_WITHIN = 20_000;
const slow = new Map<string, Promise<unknown>>();

async function answer(work: Promise<unknown>, id: string = crypto.randomUUID()): Promise<unknown> {
  const pending = Symbol();
  const result = await Promise.race([work, Bun.sleep(ANSWER_WITHIN).then(() => pending)]);
  if (result !== pending) {
    slow.delete(id);
    return result;
  }
  slow.set(id, work);
  return { pending: id };
}

const server = Bun.serve({
  hostname: env.CAST_HOST ?? "127.0.0.1",
  port: Number(env.CAST_PORT ?? 8765),
  idleTimeout: 120,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (req.headers.get("authorization") !== `Bearer ${token}`) {
      return Response.json({ ok: false, error: "Wrong token" }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const waiting = path === "/result" ? slow.get(body.id) : undefined;
    const handler = req.method === "POST" ? routes[path] : undefined;
    if (!handler && !waiting) return Response.json({ ok: false, error: "Not found" }, { status: 404 });
    try {
      return Response.json(await (waiting ? answer(waiting, body.id) : answer(Promise.resolve(handler!(body)))));
    } catch (e) {
      slow.delete(body.id);
      console.error(e);
      return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  },
});

process.on("exit", () => {
  player.close();
  rmSync(subtitleDir, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(0));

console.log(`Receiver on ${server.url}\nToken file: ${join(configDir, "token")}`);
