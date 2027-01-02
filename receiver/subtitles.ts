import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { identify, label, parseTitle, type Guess, type PageInfo } from "./identify.ts";
import type { Players } from "./players.ts";
import type { SubtitleLanguage } from "./languages.ts";
import type { RemoteFile } from "./probe.ts";

type Result = { ok: true; source: string } | { ok: false; error: string; more?: boolean };
type Playing = { page: PageInfo; files: RemoteFile[]; duration?: number | null };
type Found = { path: string; title: string; source: string };
/** Where a file came from: the address in a page, or the id of the online search. */
type Origin = { url: string } | { id: string };

const NOTHING: Result = { ok: false, error: "Nothing is playing" };
const CHANGED: Result = { ok: false, error: "The video changed during the search" };

/** A search that broke. What was already tried is not offered again at the next press. */
function searchFailed(e: unknown): Result {
  console.error(e);
  return { ok: false, error: `The subtitle search failed: ${e instanceof Error ? e.message : e}`, more: true };
}

const seconds = (stamp: string) =>
  stamp.replace(",", ".").split(":").reduce((total, part) => total * 60 + Number(part), 0);

/** Is this the dialogue of the video on screen, in this language? Pages also load thumbnails and chapters as VTT. */
export function isDialogue(text: string, language: SubtitleLanguage, duration?: number | null): boolean {
  if (/#xywh=/.test(text)) return false;
  const ends = [...text.matchAll(/-->\s*((?:\d+:)?\d+:\d+[.,]\d+)/g)].map((m) => seconds(m[1]!));
  if (ends.length < 10) return false;
  const last = Math.max(...ends);
  if (duration && (last > duration + 90 || last < duration * 0.7)) return false;
  const words = text.match(language.words)?.length ?? 0;
  return words / ends.length > 0.3;
}

export class Subtitles {
  private playing: Playing | null = null;
  private streamTracks = new Set<number>();
  /** The title typed for this video, which replaces the guess. */
  private typed: Guess | null = null;
  /** Stream tracks and page files already shown or ruled out, then the same for online ids. */
  private seen = new Set<string>();
  private seenOnline = new Set<string>();
  /** The files added to a player, by path. */
  private origins = new Map<string, Origin>();
  /** The video of the search under way. */
  private searching: Playing | null = null;

  constructor(
    private players: Players,
    private options: { language: SubtitleLanguage; directory: string; python: string; accountFile: string },
  ) {}

  /**
   * Call each time a video gets the screen. One returned to still has the files added to it. False when
   * another has taken its place meanwhile.
   */
  async reset(playing: Playing): Promise<boolean> {
    this.playing = playing;
    this.typed = null;
    this.forget();
    this.streamTracks.clear();
    const tracks = await this.players.subtitleTracks();
    if (this.playing !== playing) return false;
    for (const track of tracks) {
      const origin = this.origins.get(track["external-filename"] ?? "");
      if (!origin) this.streamTracks.add(track.id);
      else if ("url" in origin) this.seen.add(origin.url);
      else this.seenOnline.add(origin.id);
    }
    return true;
  }

  guess(): string | null {
    const id = this.identity();
    return id ? label(id) : null;
  }

  /**
   * Show the best subtitles not shown yet. A typed title is only searched online, and kept for the next
   * calls. Unless `another` is wanted, those of the stream already showing will do.
   */
  async next(typed?: string, another = true): Promise<Result> {
    const playing = this.playing;
    if (playing && this.searching === playing) return { ok: false, error: "Already looking for subtitles" };
    if (!playing) return NOTHING;
    this.searching = playing;
    try {
      if (!(await this.isOnScreen(playing))) return CHANGED;
      if ((await this.players.status()).state === "idle") return NOTHING;
      if (typed) this.typed = parseTitle(typed);
      const id = this.identity();
      await this.players.message(`Looking for subtitles${id ? `: ${label(id)}` : ""}...`, 60);
      const result = await this.search(playing, id, another).catch(searchFailed);
      // Another video has its own search by now, and its own message.
      if (this.searching !== playing) return result;
      await this.players.message(result.ok ? `Subtitles: ${result.source}` : result.error, 4);
      // After the last one, the next press starts over.
      if (!result.ok && !result.more && this.playing === playing) this.forget();
      return result;
    } finally {
      if (this.searching === playing) this.searching = null;
    }
  }

  /** Whether what is asked now of the player on screen reaches this video: waits for the swap under way. */
  private async isOnScreen(playing: Playing) {
    await this.players.swapped();
    return this.playing === playing;
  }

  private identity(): Guess | null {
    return this.typed ?? (this.playing && identify(this.playing.page));
  }

  private forget() {
    this.seen.clear();
    this.seenOnline.clear();
  }

  private async search(playing: Playing, id: Guess | null, another: boolean): Promise<Result> {
    if (!this.typed) {
      const fromStream = await this.fromStream(playing, another);
      if (fromStream) return fromStream;
      const file = await this.fromPage(playing);
      if (file) return this.show(file, playing);
      if (this.playing !== playing) return CHANGED;
    }
    const found = await this.online(id, playing);
    return "path" in found ? this.show(found, playing) : found;
  }

  private async show({ path, title, source }: Found, playing: Playing): Promise<Result> {
    if (!(await this.isOnScreen(playing))) return CHANGED;
    await this.players.addSubtitle(path, title, this.options.language.code);
    return { ok: true, source };
  }

  private async fromStream(playing: Playing, another: boolean): Promise<Result | null> {
    if (!(await this.isOnScreen(playing))) return CHANGED;
    const tracks = await this.players.subtitleTracks();
    if (!(await this.isOnScreen(playing))) return CHANGED;
    if (!another) tracks.sort((a, b) => Number(b.selected) - Number(a.selected));
    for (const track of tracks) {
      const key = `track:${track.id}`;
      const language = (track.lang ?? "").toLowerCase().split("-")[0]!;
      if (!this.streamTracks.has(track.id) || this.seen.has(key) || !this.options.language.names.includes(language)) continue;
      this.seen.add(key);
      if (track.selected && another) continue; // Already on screen, and not what was wanted.
      await this.players.selectSubtitle(track.id);
      return { ok: true, source: `from the video${track.title ? ` (${track.title})` : ""}` };
    }
    return null;
  }

  private async fromPage({ files, duration }: Playing): Promise<Found | null> {
    // A page that switches videos keeps the older files in the list, so start with the latest.
    for (const { url, headers } of files.toReversed()) {
      if (this.seen.has(url)) continue;
      this.seen.add(url);
      const text = await download(url, headers);
      if (!text || !isDialogue(text, this.options.language, duration)) continue;
      const path = join(this.options.directory, `page-${Bun.hash(url).toString(36)}.${text.includes("WEBVTT") ? "vtt" : "srt"}`);
      writeFileSync(path, text);
      this.origins.set(path, { url });
      return { path, title: "from the page", source: "from the page" };
    }
    return null;
  }

  private async online(id: Guess | null, playing: Playing): Promise<Found | Result> {
    if (!id) return { ok: false, error: "Could not tell what this video is: type its title in the extension" };
    if (id.series) {
      return { ok: false, error: `Which episode? Type it in the extension, like "${id.title} S01E01"` };
    }
    const { language, directory, python, accountFile } = this.options;
    if (!existsSync(python)) return { ok: false, error: "Online search is not installed: run `bun run setup`" };
    const request = {
      title: id.title,
      year: id.year,
      season: id.episode?.season,
      episode: id.episode?.number,
      language: language.code,
      directory,
      duration: playing.duration,
      skip: [...this.seenOnline],
      account: existsSync(accountFile) ? readAccount(accountFile) : undefined,
    };
    const proc = Bun.spawn([python, join(import.meta.dir, "search_subtitles.py")], {
      stdin: new Blob([JSON.stringify(request)]),
      stdout: "pipe",
      stderr: "inherit",
      timeout: 60_000,
    });
    const output = await new Response(proc.stdout).text();
    if (this.playing !== playing) return CHANGED;
    const found = readResult(output);
    const other = this.seenOnline.size ? " other" : "";
    for (const rejected of found.rejected) this.seenOnline.add(rejected);
    if (!found.ok) {
      const again = found.more ? ": press again to try more" : "";
      return { ok: false, error: `No${other} subtitles for ${label(id)} (${found.error}${again})`, more: found.more };
    }
    this.seenOnline.add(found.id);
    this.origins.set(found.path, { id: found.id });
    const warning = found.warning ? ` - ${found.warning}` : "";
    return { path: found.path, title: found.provider, source: `${label(id)} (${found.provider})${warning}` };
  }
}

/** The parser's own error quotes the file, password included: it is never passed on. */
function readAccount(file: string): object {
  const text = readFileSync(file, "utf8");
  let account: any;
  try {
    account = JSON.parse(text);
  } catch {
    throw new Error(`${basename(file)} is not valid JSON`);
  }
  const given = (value: unknown) => typeof value === "string" && value !== "";
  if (!given(account?.username) || !given(account?.password)) {
    throw new Error(`${basename(file)} needs a "username" and a "password", both in quotes`);
  }
  return account;
}

/** What is not a result may quote the request, account included: it is not passed on either. */
function readResult(output: string) {
  try {
    const result = JSON.parse(output);
    if (Array.isArray(result.rejected)) return result;
  } catch {}
  throw new Error("the online search gave no result that can be read");
}

async function download(url: string, headers: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > 5_000_000) return null;
    return await res.text();
  } catch {
    return null; // Unreachable outside the browser.
  }
}
