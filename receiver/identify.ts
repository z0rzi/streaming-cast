/** What the page says about its video, as collected by the extension. */
export type PageInfo = {
  url?: string;
  title?: string;
  ogTitle?: string;
  ogType?: string;
  heading?: string;
  jsonLd?: string[];
  /** What the page tells the browser's media controls. */
  media?: { title?: string; artist?: string; album?: string };
  /** Distinct episode markers visible on the page, such as "S1 E2". */
  markers?: string[];
  /** Requests naming a season and an episode, oldest first. */
  requests?: string[];
  /** Links of the page named after a season only, such as "Season 2". */
  seasons?: SeasonLink[];
};

type SeasonLink = { season: number; url: string };

type Episode = { season: number; number: number };

export type Identity = { title: string; year?: number; episode?: Episode };

/** `series` without an episode: searching would find the wrong thing, such as a film of the same name. */
export type Guess = Identity & { series?: boolean };

// background.js has its own copy, to find these in the page's text.
const EPISODE = [
  /\bS(\d{1,2})\s*[:.,-]?\s*(?:E|EP)\s*(\d{1,3})\b/i,
  /\b(?:season|saison|series)\s*(\d{1,2})\D{1,12}?(?:episode|épisode|ep\.?)\s*(\d{1,3})\b/i,
  /\b(\d{1,2})x(\d{2,3})\b/,
];
const SHOWS = "tv|tv-?shows?|series?|shows?";
const SERIES_PATH = new RegExp(`/(?:${SHOWS}|episodes?)(?:/|$)`, "i");
const NUMBERED_PATH = new RegExp(`/(?:${SHOWS})/[^/]+(?:/[^/]+)*?/(\\d{1,2})/(\\d{1,3})/?$`, "i");
// /watch/<show>-<id>/4: each season has an address of its own. A single word may be a category, before a database id.
const SEASONLESS_PATH = /\/watch\/([^/]+-[^/]+)\/(\d{1,3})\/?$/i;
const FILM_PATH = /\/(?:movies?|films?)(?:\/|$)/i;

export function label({ title, year, episode }: Identity): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return title + (episode ? ` S${two(episode.season)}E${two(episode.number)}` : "") + (year ? ` (${year})` : "");
}

function findEpisode(text: string): { episode: Episode; before: string; after: string } | null {
  for (const pattern of EPISODE) {
    const m = text.match(pattern);
    if (!m) continue;
    const end = m.index! + m[0].length;
    return { episode: { season: Number(m[1]), number: Number(m[2]) }, before: text.slice(0, m.index), after: text.slice(end) };
  }
  return null;
}

type Located = { episode: Episode; /** The same address, for another episode, unless it cannot be told. */ move: (to: Episode) => string | null };

function locateEpisode(address: string, seasons: SeasonLink[] = []): Located | null {
  let url: URL;
  let path: string;
  try {
    url = new URL(address);
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const edited = (change: (copy: URL) => void) => {
    const copy = new URL(url);
    change(copy);
    return copy.href;
  };

  // One space for each separator, so that positions are the same in both.
  const words = path.replace(/[-_/]/g, " ");
  // /tv/<show>/1/2 comes last.
  for (const [pattern, text] of [...EPISODE.map((p) => [p, words] as const), [NUMBERED_PATH, path] as const]) {
    const m = new RegExp(pattern.source, `${pattern.flags}d`).exec(text);
    if (!m) continue;
    const [season, number] = [m[1]!, m[2]!];
    const [seasonAt, numberAt] = [m.indices![1]!, m.indices![2]!];
    return {
      episode: { season: Number(season), number: Number(number) },
      move: (to) => {
        const [newSeason, newNumber] = renumber(season, number, to);
        const moved = path.slice(0, seasonAt[0]) + newSeason + path.slice(seasonAt[1], numberAt[0]) + newNumber + path.slice(numberAt[1]);
        return edited((copy) => { copy.pathname = moved; });
      },
    };
  }

  // ?season=1&episode=2, seasonNumber, episode_id... A long number is a database id, not a position.
  const param = (name: string, digits: number) =>
    [...url.searchParams].find(
      ([key, value]) =>
        new RegExp(`^${name}[-_]?(?:number|num|nr|no|id)?$`, "i").test(key) && new RegExp(`^\\d{1,${digits}}$`).test(value),
    );
  const [season, number] = [param("season", 2), param("episode", 3)];
  // Some sites give films a season and an episode too.
  if (season && number && !FILM_PATH.test(path)) {
    return {
      episode: { season: Number(season[1]), number: Number(number[1]) },
      move: (to) => {
        const [newSeason, newNumber] = renumber(season[1], number[1], to);
        return edited((copy) => {
          copy.searchParams.set(season[0], newSeason);
          copy.searchParams.set(number[0], newNumber);
        });
      },
    };
  }

  const seasonless = FILM_PATH.test(path) ? null : path.match(SEASONLESS_PATH);
  if (seasonless) {
    const [tail, show, number] = seasonless as [string, string, string];
    const showIn = (link: SeasonLink) =>
      URL.canParse(link.url) ? decodeURIComponent(new URL(link.url).pathname).split("/").filter(Boolean).at(-1) : undefined;
    const listed = seasons.find((link) => showIn(link) === show)?.season;
    const season = listed ?? Number(show.match(/(?:^|-)(?:season|saison)-(\d{1,2})(?:-|$)/i)?.[1] ?? 1);
    return {
      episode: { season, number: Number(number) },
      move: (to) => {
        // The links are of this show only if this season is among them.
        const other = listed == null ? undefined : seasons.find((link) => link.season === to.season);
        const newShow = to.season === season ? show : other && showIn(other);
        if (!newShow) return null;
        const [, newNumber] = renumber("", number, to);
        const moved = path.slice(0, -tail.length) + tail.replace(`${show}/${number}`, () => `${newShow}/${newNumber}`);
        return edited((copy) => { copy.pathname = moved; });
      },
    };
  }

  // A site of a single page keeps its address after the "#".
  const route = url.hash.match(/^#!?(?=\/)/)?.[0];
  if (!route) return null;
  const inner = locateEpisode(url.origin + url.hash.slice(route.length), seasons);
  return inner && {
    episode: inner.episode,
    move: (to) => {
      const moved = inner.move(to);
      return moved && edited((copy) => { copy.hash = route + moved.slice(url.origin.length); });
    },
  };
}

/** Writes an episode as the address does: "01" stays on two digits. */
function renumber(season: string, number: string, to: Episode): [string, string] {
  const padded = [season, number].some((n) => n.startsWith("0"));
  const write = (n: number, old: string) => String(n).padStart(padded ? old.length : 1, "0");
  return [write(to.season, season), write(to.number, number)];
}

export const episodeFromUrl = (address: string, seasons?: SeasonLink[]): Episode | null =>
  locateEpisode(address, seasons)?.episode ?? null;

/** Where the next episode may be: later in the season, or else at the start of the next one. */
export function nextEpisodeUrls(address: string, seasons?: SeasonLink[]): string[] {
  const found = locateEpisode(address, seasons);
  if (!found) return [];
  const { season, number } = found.episode;
  return [found.move({ season, number: number + 1 }), found.move({ season: season + 1, number: 1 })].filter((url) => url !== null);
}

/** Read a title: "Name (1968)", "Name S01E02", "Name - Season 1 Episode 2". A `tidy` drops what a page adds around it. */
export function parseTitle(text: string, tidy: (part: string, exact: boolean) => string = trim): Identity | null {
  const line = text.replace(/\s+/g, " ").trim();
  const year = line.match(/[([]((?:19|20)\d{2})[)\]]/);
  const found = findEpisode(line);
  // The name normally comes before the year or the episode; otherwise it follows.
  const marks = [year?.index, found?.before.length].filter((i) => i != null);
  const withoutYear = (part: string) => (year ? part.replace(year[0], " ") : part);
  const title = marks.length
    ? tidy(line.slice(0, Math.min(...marks)), true) || tidy(withoutYear(found?.after ?? line), false)
    : tidy(line, false);
  if (!title) return null;
  return { title, ...(year && { year: Number(year[1]) }), ...(found && { episode: found.episode }) };
}

const trim = (part: string) => part.replace(/^[\s:,.–—|-]+|[\s:,(–—|-]+$/g, "");

/** Drop the site's name and phrases like "Watch ... online free". `exact`: a dash is part of the name. */
const tidyFor = (site: string) => (text: string, exact: boolean) => {
  const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const parts = text
    .split(/\s*\|\s*|\s+[·•]\s+/)
    .flatMap((part) => {
      const pieces = part.split(/\s+[-–—]\s+/).filter((piece) => compact(piece) !== site);
      return exact ? [pieces.join(" - ")] : pieces;
    })
    .map((part) =>
      trim(part)
        .replace(/^(?:watch|stream|regarder)\s+/i, "")
        .replace(/(?:\s+(?:watch online|online|for free|(?<=\b(?:online|streaming)\s+)free|en streaming|streaming|en ligne|gratuit(?:ement)?|full (?:movie|film|episode)|in hd|hd|1080p|720p|4k))+$/i, ""),
    );
  return trim(parts.find((part) => trim(part)) ?? "");
};

type Json = { [key: string]: unknown };
const asText = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const asNumber = (v: unknown) => {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : undefined;
};
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"');

function readJsonLd(blocks: string[]): { identity: Identity | null; series: boolean } {
  const nodes: Json[] = [];
  const collect = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") {
      nodes.push(v as Json);
      collect((v as Json)["@graph"]);
    }
  };
  for (const block of blocks) {
    try {
      collect(JSON.parse(block));
    } catch {}
  }
  const ofType = (type: string) => nodes.filter((n) => [n["@type"]].flat().includes(type));

  const episodes = ofType("TVEpisode");
  const series = episodes.length > 0 || ofType("TVSeries").length > 0 || ofType("TVSeason").length > 0;
  if (episodes.length === 1) {
    const [episode] = episodes as [Json];
    const season = episode.partOfSeason as Json | undefined;
    const show = (episode.partOfSeries ?? season?.partOfSeries) as Json | undefined;
    const title = decode(asText(show?.name));
    const [inSeason, number] = [asNumber(season?.seasonNumber), asNumber(episode.episodeNumber)];
    if (title && inSeason != null && number != null) {
      return { identity: { title, episode: { season: inSeason, number } }, series };
    }
  }
  const movie = ofType("Movie")[0];
  const title = decode(asText(movie?.name));
  if (!title || series) return { identity: null, series };
  const year = asNumber(asText(movie?.datePublished).match(/(19|20)\d{2}/)?.[0]);
  return { identity: { title, ...(year && { year }) }, series };
}

export function identify(page: PageInfo): Guess | null {
  const structured = readJsonLd(page.jsonLd ?? []);
  if (structured.identity) return structured.identity;

  const address = page.url ?? "";
  const { hostname = "", pathname = "" } = URL.canParse(address) ? new URL(address) : {};
  const tidy = tidyFor(hostname.replace(/^www\./, "").split(".").at(-2) ?? "");

  const { media } = page;
  const texts = [page.title, page.ogTitle, page.heading, media?.title].filter((t): t is string => Boolean(t?.trim()));
  const parsed = texts.map((t) => parseTitle(t, tidy)).filter((i) => i !== null);
  const best = parsed.find((i) => i.episode) ?? parsed.find((i) => i.year) ?? parsed[0];
  if (!best || best.episode) return best ?? null;

  // The title does not say which episode. Surest clue first: a page may already be requesting the next one.
  const markers = page.markers ?? [];
  const episode =
    findEpisode([media?.album, media?.artist, media?.title].filter(Boolean).join(" "))?.episode ??
    episodeFromUrl(address, page.seasons) ??
    (markers.length === 1 ? findEpisode(markers[0]!)?.episode : null) ??
    (FILM_PATH.test(pathname) ? null : page.requests?.map((url) => episodeFromUrl(url)).findLast((e) => e !== null));
  if (episode) {
    // "Name Episode 4", without the season.
    const ending = best.title.match(/^(.+?)[\s:,.–—|-]+(?:episode|épisode|ep\.?)\s*(\d{1,3})$/i);
    const title = ending && Number(ending[2]) === episode.number ? ending[1]! : best.title;
    return { ...best, title, episode };
  }

  const series = structured.series || SERIES_PATH.test(pathname) || /tv_show|episode/i.test(page.ogType ?? "");
  return series ? { ...best, series } : best;
}
