import type { RemoteFile } from "./probe.ts";

/*
 * Some video hosts list plain addresses in their playlists, which their own player scrambles before
 * asking for them. After a few plain ones, they answer with an ad in place of the video for a while.
 */
const MARK = "/x-en-x/";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SUBSTITUTES = "DlChEXitLONYRkFjAsnBbymWzSHMqKPgQZpvwerofJTVdIuUcxaG";
/** The files the host's player scrambles the address of. */
const SCRAMBLED_FILE = /\.(ts|m3u8|webm|mpd)$/;

const substitute = (text: string, from: string, to: string) => text.replace(/[A-Za-z]/g, (c) => to[from.indexOf(c)]!);

/** The path and query behind a scrambled address; null for any other address. */
function hidden(url: string): string | null {
  const { pathname } = new URL(url);
  if (!pathname.startsWith(MARK)) return null;
  try {
    return atob(substitute(pathname.slice(MARK.length), SUBSTITUTES, LETTERS)).match(/^\d+\/(\/.*)$/)?.[1] ?? null;
  } catch {
    return null; // Made in a way not known here.
  }
}

export const isScrambled = (url: string) => hidden(url) !== null;

/** The hour is part of the address: the host refuses it a day later, but not six hours later. */
export function scramble(url: string, now = Date.now()): string {
  const { origin, pathname, search } = new URL(url);
  if (pathname.startsWith(MARK) || !SCRAMBLED_FILE.test(pathname)) return url;
  const text = btoa(`${Math.round(now / 3_600_000)}/${pathname}${search}`);
  return origin + MARK + substitute(text, LETTERS, SUBSTITUTES);
}

/** The address as the playlists write it. */
export function unscramble(url: string): string {
  const path = hidden(url);
  return path === null ? url : new URL(url).origin + path;
}

/** What tells a stream from another: a scrambled address changes with the hour, and its query with each visit. */
export const streamKey = (url: string) => (isScrambled(url) ? new URL(unscramble(url)).pathname : url);

/** What the addresses in a playlist are relative to, from the address asked for and the one that answered. */
function baseOf(asked: string, answered: string): string {
  if (!isScrambled(answered)) return answered;
  const base = new URL(unscramble(asked));
  base.host = new URL(answered).host; // Maybe another of the host's servers.
  return base.href;
}

/** The address to ask for a file listed in a playlist, as the page's player would. */
export function addressListedIn(playlist: { asked: string; answered: string }, file: string): string {
  const url = new URL(file, baseOf(playlist.asked, playlist.answered)).href;
  return isScrambled(playlist.asked) ? scramble(url) : url;
}

/** Gives every address of an HLS playlist through `rewrite`, which is told whether it is a playlist's. */
function rewriteAddresses(text: string, rewrite: (address: string, isPlaylist: boolean) => string) {
  const isMaster = text.includes("#EXT-X-STREAM-INF");
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.startsWith("#")) return line.trim() ? rewrite(line.trim(), isMaster) : line;
      const isPlaylist = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF):/.test(line);
      return line.replace(/([:,]URI=")([^"]+)"/g, (_, start, uri) => `${start}${rewrite(uri, isPlaylist)}"`);
    })
    .join("\n");
}

/** Puts `mirror` in front of the full addresses of a DASH playlist. The others are relative to these, or to the playlist's. */
const mirrorAddresses = (text: string, mirror: string) =>
  text.replace(
    /(<BaseURL\b[^>]*>\s*|\s(?:media|initialization|sourceURL)=")(https?):\/\//g,
    (_, start, scheme) => `${start}${mirror}${scheme}/`,
  );

/** Hands the playlists of such hosts to mpv, with the addresses their own player would ask for. */
export class ScrambledPlaylists {
  private streams = new Map<string, Record<string, string>>(); // id -> headers
  private server: ReturnType<typeof Bun.serve> | null = null;

  /** The address to give mpv for the playlist. Works until a `forgetAllBut` that leaves it out. */
  addressOf({ url, headers }: RemoteFile, format: "hls" | "dash" = "hls"): string {
    // For mpv alone, on this computer.
    this.server ??= Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, fetch: (req) => this.answer(req) });
    const id = crypto.randomUUID();
    this.streams.set(id, headers);
    return format === "dash" ? this.mirror(id) + unscramble(url).replace("://", "/") : this.local(id, url);
  }

  /** Forgets every playlist but those of these addresses, which may also be others than its own. */
  forgetAllBut(addresses: string[]) {
    for (const id of this.streams.keys()) if (!addresses.some((address) => address.includes(id))) this.streams.delete(id);
  }

  close() {
    this.server?.stop(true);
  }

  private local(id: string, playlist: string) {
    return `${this.server!.url}${id}/index.m3u8?of=${encodeURIComponent(playlist)}`;
  }

  /**
   * What precedes the addresses of a DASH stream, whose "://" becomes "/". mpv makes the address of each
   * segment from a pattern, so they can only be scrambled once asked for.
   */
  private mirror(id: string) {
    return `${this.server!.url}${id}/mirror/`;
  }

  private async answer(req: Request): Promise<Response> {
    const { pathname, search, searchParams } = new URL(req.url);
    const id = pathname.split("/")[1]!;
    const headers = this.streams.get(id);
    const [, scheme, rest] = pathname.match(/^\/[^/]+\/mirror\/(https?)\/(.+)$/) ?? [];
    const mirrored = scheme && `${scheme}://${rest}${search}`;
    if (headers && mirrored && !pathname.endsWith(".mpd")) return Response.redirect(scramble(mirrored));
    const playlist = mirrored ?? searchParams.get("of");
    if (!headers || !playlist) return new Response(null, { status: 404 });
    try {
      const res = await fetch(scramble(playlist), { headers, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        const wait = res.headers.get("retry-after");
        return new Response(null, { status: res.status, headers: wait ? { "Retry-After": wait } : {} });
      }
      if (mirrored) {
        const text = mirrorAddresses(await res.text(), this.mirror(id));
        return new Response(text, { headers: { "Content-Type": "application/dash+xml" } });
      }
      const base = baseOf(playlist, res.url);
      const text = rewriteAddresses(await res.text(), (address, isPlaylist) => {
        const url = new URL(address, base).href;
        return isPlaylist ? this.local(id, url) : scramble(url);
      });
      return new Response(text, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } });
    } catch {
      return new Response(null, { status: 502 });
    }
  }
}
