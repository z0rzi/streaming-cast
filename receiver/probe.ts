import { addressListedIn } from "./scrambled.ts";

/** A file the page loaded, with the headers it was asked with. */
export type RemoteFile = { url: string; headers: Record<string, string> };

export type Probe = {
  url: string;
  status: number | null;
  /** "track" is a playlist with no picture: audio or subtitles alone. */
  kind: "master" | "media" | "dash" | "file" | "track" | "unknown";
  drm: boolean;
  live: boolean;
  /** Seconds; null when the manifest does not say. */
  duration: number | null;
  /** Languages of the separate audio tracks, when the manifest names them. */
  audio?: string[];
  error?: string;
};

type Parsed = Pick<Probe, "kind" | "drm" | "live" | "duration" | "audio"> & { firstVariant?: string };

const DRM_KEY = /METHOD=SAMPLE-AES|KEYFORMAT="(?!identity")[^"]+"/;

export function parseManifest(text: string): Parsed | null {
  const body = text.replace(/^\uFEFF/, "").trimStart();
  if (body.startsWith("#EXTM3U")) return parseHls(body);
  if (/<MPD[\s>]/.test(body.slice(0, 5000))) return parseDash(body);
  return null;
}

function parseHls(body: string): Parsed {
  const lines = body.split(/\r?\n/).map((l) => l.trim());
  const drm = lines.some((l) => /^#EXT-X-(SESSION-)?KEY:/.test(l) && DRM_KEY.test(l));

  const variant = lines.findIndex((l) => l.startsWith("#EXT-X-STREAM-INF"));
  if (variant >= 0) {
    const firstVariant = lines.slice(variant + 1).find((l) => l && !l.startsWith("#"));
    const audio = lines.filter((l) => /^#EXT-X-MEDIA:.*TYPE=AUDIO/.test(l)).map((l) => l.match(/[:,]LANGUAGE="([^"]+)"/)?.[1]);
    return { kind: "master", drm, live: false, duration: null, firstVariant, ...languages(audio) };
  }

  const duration = lines
    .filter((l) => l.startsWith("#EXTINF:"))
    .reduce((sum, l) => sum + (parseFloat(l.slice(8)) || 0), 0);
  const segments = lines.filter((l) => l && !l.startsWith("#"));
  const pictureless = segments.length > 0 && segments.every((l) => /\.(vtt|webvtt|srt|aac|m4a|mp3|ac3|ec3)(\?|$)/i.test(l));
  const ended = lines.some((l) => l === "#EXT-X-ENDLIST" || l === "#EXT-X-PLAYLIST-TYPE:VOD");
  return { kind: pictureless ? "track" : "media", drm, live: !ended, duration };
}

function parseDash(body: string): Parsed {
  const iso = body.match(
    /mediaPresentationDuration="P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?"/,
  );
  const [d, h, m, s] = [1, 2, 3, 4].map((i) => Number(iso?.[i] ?? 0)) as [number, number, number, number];
  return {
    kind: "dash",
    drm: /<(\w+:)?ContentProtection[\s>]/.test(body),
    live: /<MPD[^>]*\stype="dynamic"/.test(body),
    duration: iso ? d * 86400 + h * 3600 + m * 60 + s : null,
    ...languages(
      [...body.matchAll(/<AdaptationSet\b[^>]*>/g)]
        .filter(([set]) => /(?:contentType|mimeType)="audio/.test(set))
        .map(([set]) => set.match(/\slang="([^"]+)"/)?.[1]),
    ),
  };
}

function languages(tags: (string | undefined)[]): { audio?: string[] } {
  const known = tags.filter((t) => t !== undefined && !/^und\b/i.test(t)).map((t) => t!.toLowerCase().split("-")[0]!);
  return known.length ? { audio: [...new Set(known)] } : {};
}

const FORMAT = { master: "hls", media: "hls", dash: "dash", file: "file", track: "track", unknown: "unknown" };

export const isHls = ({ kind }: Probe) => FORMAT[kind] === "hls";

/** A site often has several sources for a video, and one may be in another language or play badly. */
export function sameSource(a: Probe, b: Probe): boolean {
  if (FORMAT[a.kind] !== FORMAT[b.kind]) return false;
  return !a.audio || !b.audio || a.audio.some((language) => b.audio!.includes(language));
}

/** Fetch a candidate the way the receiver does, without the browser's session. */
export async function probe({ url, headers }: RemoteFile, followVariant = true): Promise<Probe> {
  const result: Probe = { url, status: null, kind: "unknown", drm: false, live: false, duration: null };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  try {
    const res = await fetch(url, { headers, signal: abort.signal });
    result.status = res.status;
    if (!res.ok) return result;
    if (/^(video|audio)\/(mp4|webm|x-matroska)/.test(res.headers.get("content-type") ?? "")) {
      return { ...result, kind: "file" };
    }
    // A manifest is small: anything bigger is something else, so do not download it.
    if (Number(res.headers.get("content-length") ?? 0) > 20_000_000) return result;

    const parsed = parseManifest(await res.text());
    if (!parsed) return result;
    const { firstVariant, ...info } = parsed;
    Object.assign(result, info);
    if (firstVariant && followVariant) {
      const child = await probe({ url: addressListedIn({ asked: url, answered: res.url }, firstVariant), headers }, false);
      result.duration = child.duration;
      result.live = child.live;
      result.drm ||= child.drm;
      if (child.status === null || child.status >= 400) result.status = child.status;
    }
    return result;
  } catch (e) {
    return { ...result, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

const isPlayable = (p: Probe) =>
  p.status !== null && p.status < 400 && p.kind !== "unknown" && p.kind !== "track" && !p.drm;

export type OnScreen = {
  /** Address of the file the page's player shows, when it is a plain one. */
  source?: string;
  duration?: number | null;
  /** The page's player holds DRM keys. */
  encrypted?: boolean;
};

const RANK = { master: 3, dash: 3, media: 2, file: 1, track: 0, unknown: 0 };

export const sameLength = (a: number, b: number) => Math.abs(a - b) <= Math.max(5, b * 0.1);

/**
 * Pick the video on screen. The list may also hold ads, and the previous videos of a page that
 * switches without reloading, so once the player's duration is known, something must fit it.
 */
export function pickBest(probes: Probe[], { source, duration, encrypted }: OnScreen = {}): Probe | null {
  // A player fed by a script (a "blob:" source) is not showing a plain file: that file is a
  // trailer or an ad playing elsewhere on the page.
  const scripted = source?.startsWith("blob:");
  // The most recent first, then a master over one of its variants.
  const playable = probes
    .filter((p) => isPlayable(p) && !(scripted && p.kind === "file"))
    .reverse()
    .sort((a, b) => RANK[b.kind] - RANK[a.kind]);

  const shown = playable.find((p) => p.url === source);
  if (shown) return shown;

  if (duration) {
    const known = playable.filter((p) => !p.live && p.duration);
    const match =
      known.find((p) => Math.abs(p.duration! - duration) < 5) ?? known.find((p) => sameLength(p.duration!, duration));
    if (match) return match;
  }
  // Clear streams beside a protected player are ads or trailers.
  if (encrypted) return null;

  const unmeasured = playable.filter((p) => p.live || !p.duration);
  if (duration) return unmeasured[0] ?? null;
  const longest = Math.max(...playable.map((p) => (p.live ? Infinity : (p.duration ?? 0))));
  return playable.find((p) => (p.live ? Infinity : (p.duration ?? 0)) >= longest - 5) ?? null;
}
