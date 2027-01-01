import { describe, expect, test } from "bun:test";
import { identify, label, parseTitle, nextEpisodeUrls } from "./identify.ts";

test.each([
  ["Night of the Living Dead (1968)", "Night of the Living Dead (1968)"],
  ["Watch Night of the Living Dead (1968) Online Free | Example", "Night of the Living Dead (1968)"],
  ["Sherlock S01E02", "Sherlock S01E02"],
  ["Sherlock - Season 1 Episode 2 - The Blind Banker", "Sherlock S01E02"],
  ["Sherlock: Saison 1, Épisode 2 en streaming", "Sherlock S01E02"],
  ["Sherlock 1x02 The Blind Banker", "Sherlock S01E02"],
  ["S1 E2 - Sherlock", "Sherlock S01E02"],
  ["Free Solo (2018)", "Free Solo (2018)"],
  ["Born Free", "Born Free"],
  ["Mission: Impossible - Fallout (2018) | Example", "Mission: Impossible - Fallout (2018)"],
  ["Example - Metropolis - Watch the full film", "Metropolis"],
  ["Spider-Man: No Way Home", "Spider-Man: No Way Home"],
  ["Blade Runner 2049 (2017)", "Blade Runner 2049 (2017)"],
])("%s", (title, expected) => expect(label(identify({ title, url: "https://example.com/x" })!)).toBe(expected));

test("structured data wins over the tab title", () => {
  const jsonLd = [JSON.stringify({ "@graph": [{
    "@type": "TVEpisode", name: "The Blind Banker", episodeNumber: "2",
    partOfSeason: { seasonNumber: 1 }, partOfSeries: { name: "Sherlock" },
  }] })];
  expect(label(identify({ title: "Blind Banker | Example", jsonLd })!)).toBe("Sherlock S01E02");
});

test("broken structured data is ignored, and the site name is dropped", () => {
  expect(identify({ url: "https://www.example.com/x", title: "Example | Metropolis", jsonLd: ["{"] })).toEqual({ title: "Metropolis" });
});

test("takes the episode from the address when the title lacks it", () => {
  expect(label(identify({ url: "https://a.com/show/sherlock/season-1/episode-2", title: "Sherlock" })!)).toBe("Sherlock S01E02");
});

test("nothing to go on", () => expect(identify({ url: "https://a.com/" })).toBeNull());

const show = { url: "https://a.com/tv/1234?play=true", title: "Metropolis" };

test.each([
  ["numbers in the address", { ...show, url: "https://a.com/tv/1234/1/2" }],
  ["the media controls", { ...show, media: { title: "The Pilot", album: "Season 1, Episode 2" } }],
  ["the only marker on the page", { ...show, markers: ["S1 E2"] }],
  ["the latest request", { ...show, requests: ["https://b.com/x?seasonId=1&episodeId=1", "https://b.com/x?seasonId=1&episodeId=2"] }],
  ["a request path", { ...show, requests: ["https://b.com/3/tv/5/season/1/episode/2"] }],
])("finds the episode from %s", (_, page) => expect(label(identify(page)!)).toBe("Metropolis S01E02"));

test("a series without a clear episode is not taken for a film", () => {
  expect(identify(show)).toEqual({ title: "Metropolis", series: true });
  expect(identify({ ...show, markers: ["S1 E1", "S1 E2"] })?.series).toBe(true);
  expect(identify({ ...show, requests: ["https://b.com/x?season_id=88123&episode_id=991234"] })?.series).toBe(true);
  expect(identify({ url: "https://a.com/movie/12", title: "Metropolis" })?.series).toBeUndefined();
});

test.each(["Free Solo (2018)", "Mission: Impossible - Fallout", "Watch Online S01E02"])("a typed title is kept as it is: %s", (typed) => {
  expect(label(parseTitle(typed)!)).toBe(typed);
});

test("a page marked up as a series asks for the episode", () => {
  const jsonLd = [JSON.stringify({ "@type": "TVSeries", name: "Sherlock" })];
  expect(identify({ url: "https://a.com/watch/sherlock", title: "Sherlock", jsonLd })?.series).toBe(true);
});

test("a film does not take the episode of the series watched before it", () => {
  const requests = ["https://b.com/x?season=1&episode=2"];
  expect(label(identify({ url: "https://a.com/movie/5", title: "Metropolis", requests })!)).toBe("Metropolis");
});

test.each([
  ["https://a.com/tv/456/38/13?play=true", "https://a.com/tv/456/38/14?play=true", "https://a.com/tv/456/39/1?play=true"],
  ["https://a.com/x-season-1-episode-9", "https://a.com/x-season-1-episode-10", "https://a.com/x-season-2-episode-1"],
  ["https://a.com/show/S01E10/", "https://a.com/show/S01E11/", "https://a.com/show/S02E01/"],
  ["https://a.com/x/saison-1/épisode-2", "https://a.com/x/saison-1/%C3%A9pisode-3", "https://a.com/x/saison-2/%C3%A9pisode-1"],
  ["https://a.com/w?id=7&season=1&episode=4", "https://a.com/w?id=7&season=1&episode=5", "https://a.com/w?id=7&season=2&episode=1"],
  ["https://a.com/#/series/5?season=1&episode=2", "https://a.com/#/series/5?season=1&episode=3", "https://a.com/#/series/5?season=2&episode=1"],
])("finds where the next episode of %s is", (url, next, nextSeason) => expect(nextEpisodeUrls(url)).toEqual([next, nextSeason]));

test.each(["https://a.com/tv/456", "https://a.com/movie/5?season=1&episode=1", "https://a.com/#/movies/5?season=1&episode=1", "nonsense"])(
  "%s has no next episode",
  (url) => expect(nextEpisodeUrls(url)).toEqual([]),
);

describe("a site where each season has its own address", () => {
  const first = "https://a.com/watch/some-show-c6fbj";
  const second = "https://a.com/watch/some-show-season-2-cp7ym";
  const seasons = [
    { season: 1, url: "https://a.com/anime/some-show-c6fbj" },
    { season: 2, url: "https://a.com/anime/some-show-season-2-cp7ym" },
  ];

  test("the next season comes from the links of the page", () => {
    expect(nextEpisodeUrls(`${first}/4?lang=sub`, seasons)).toEqual([`${first}/5?lang=sub`, `${second}/1?lang=sub`]);
    expect(nextEpisodeUrls(`${second}/1?lang=sub`, seasons)).toEqual([`${second}/2?lang=sub`]);
  });

  test("without links of this show, only the same season is known", () => {
    expect(nextEpisodeUrls(`${first}/4`)).toEqual([`${first}/5`]);
    expect(nextEpisodeUrls("https://a.com/watch/other-show-x1y2z/4", seasons)).toEqual(["https://a.com/watch/other-show-x1y2z/5"]);
  });

  test("a category before a database id is not a show", () => expect(nextEpisodeUrls("https://a.com/watch/tv/456")).toEqual([]));

  test("the episode is named with its season", () => {
    const named = (url: string, title: string) => label(identify({ url, title, seasons })!);
    expect(named(`${first}/4`, "Watch Some Show Episode 4 Online Free in HD | A")).toBe("Some Show S01E04");
    expect(named(`${second}/1`, "Watch Some Show Season 2 Episode 1 Online Free in HD | A")).toBe("Some Show S02E01");
  });
});
