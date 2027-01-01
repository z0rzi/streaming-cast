import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askMpv, dialogue, EpisodeServer, mpvRunning, settled, until } from "./episodes.fixture.ts";
import type { PlayRequest, SubtitleTrack } from "./player.ts";
import { subtitleLanguage } from "./languages.ts";
import { Players } from "./players.ts";
import { Subtitles } from "./subtitles.ts";

setDefaultTimeout(60_000);

const server = new EpisodeServer();
const french = { audio: ["fre", "jpn"], subtitles: ["fre", "eng"], qualities: 2 };
const first = server.add("first.mkv", 30, french);
const same = server.add("same.mkv", 30, french);
/** Other numbers, and another name for Japanese. */
const moved = server.add("moved.mkv", 30, { audio: ["eng", "fre", "ja"], subtitles: ["ger", "fre", "eng"] });
/** Neither Japanese nor English subtitles. */
const without = server.add("without.mkv", 30, { audio: ["fre", "ger"], subtitles: ["fre", "ger"] });
const ahead = server.add("ahead.mkv", 30, french);
/** With no subtitles of their own. */
const plain = [1, 2].map((n) => server.add(`plain${n}.mkv`, 30));
const sockets = join(server.directory, "sockets");
mkdirSync(sockets);
const fetched = join(server.directory, "fetched.srt");
writeFileSync(fetched, dialogue());

let players: Players;
type Episode = { url: string; path: string };
const request = ({ url, path }: Episode, more: Partial<PlayRequest> = {}): PlayRequest => ({ url, title: path, resolvePage: false, ...more });
async function cast(episodes: Episode[], episodesAhead = 0) {
  players = new Players(sockets, {
    ytdlSubtitles: "en",
    extraArgs: ["--no-config", "--really-quiet", "--vo=null", "--ao=null"],
    bufferBytes: 1024 ** 3,
    bufferDirectory: server.directory,
    episodesAhead,
    comfortable: { from: 300, under: 120 },
  });
  expect(await players.play(request(episodes[0]!))).toEqual({ ok: true });
  for (const episode of episodes.slice(1)) expect(players.add(request(episode))).toBe(true);
  await playing(episodes[0]!);
}
const playing = ({ path }: Episode) =>
  until(`${path} to play`, async () => {
    const { state, title, position } = await players.status();
    return state === "playing" && title === path && Number(position) > 0.2;
  });
/** Asks the player on screen, the one that is not paused. */
async function ask(...command: unknown[]) {
  for (const name of readdirSync(sockets)) {
    const socket = join(sockets, name);
    // A hidden one that starts is not paused yet, but has no video.
    const moving = await Promise.all(["pause", "time-pos"].map((p) => askMpv(socket, "get_property", p).catch(() => null)));
    if (moving[0] === false && moving[1] !== null) return askMpv(socket, ...command);
  }
  throw new Error("No player on screen");
}
const set = (name: string, value: unknown) => ask("set_property", name, value);
const get = (...names: string[]) => Promise.all(names.map((name) => ask("get_property", name)));
/** The language of what is heard, and of what is read. */
async function languages() {
  const [tracks, visible] = (await get("track-list", "sub-visibility")) as [SubtitleTrack[], boolean];
  const of = (type: string) => tracks.find((t) => t.type === type && t.selected)?.lang ?? null;
  return [of("audio"), visible ? of("sub") : null];
}
async function go(key: ">" | "<", to: Episode) {
  await ask("keypress", key);
  await playing(to);
}

afterEach(async () => {
  await players.stop();
  server.rates.clear();
  await until("no mpv", () => !mpvRunning(server.directory).length);
});
afterAll(() => server.close());

test("the volume, the mute state and the speed stay the same, both ways; the timing shift and the quality do not", async () => {
  await cast([first, same]);
  await ask("keypress", "_");
  await until("the other quality", async () => (await get("vid"))[0] === 2);
  for (const [name, value] of Object.entries({ volume: 35, mute: true, speed: 1.5, "sub-delay": 2 })) await set(name, value);
  await go(">", same);
  expect(await get("volume", "mute", "speed", "sub-delay", "vid")).toEqual([35, true, 1.5, 0, 1]);

  for (const [name, value] of Object.entries({ volume: 60, mute: false, speed: 1.25, "sub-delay": -1 })) await set(name, value);
  await go("<", first);
  expect(await get("volume", "mute", "speed", "sub-delay", "vid")).toEqual([60, false, 1.25, 0, 1]);
});

test("the audio and subtitle languages are found again, whatever their number, and come back after an episode without them", async () => {
  await cast([first, moved, without, same]);
  expect(await languages()).toEqual(["fre", "fre"]);
  await set("aid", 2);
  await set("sid", 2);
  await go(">", moved);
  expect(await languages()).toEqual(["ja", "eng"]);
  await go(">", without);
  expect(await languages()).toEqual(["fre", "fre"]);
  await go(">", same);
  expect(await languages()).toEqual(["jpn", "eng"]);

  await set("aid", 1);
  await set("sid", 1);
  await go("<", without);
  expect(await languages()).toEqual(["fre", "fre"]);
});

test("languages chosen in an episode apply to the one returned to", async () => {
  await cast([first, same]);
  await go(">", same);
  await set("aid", 2);
  await set("sid", 2);
  await go("<", first);
  expect(await languages()).toEqual(["jpn", "eng"]);
});

test("hidden subtitles stay hidden, whichever way they were", async () => {
  await cast([first, same, moved]);
  await set("sid", "no");
  await go(">", same);
  expect(await languages()).toEqual(["fre", null]);
  await set("sid", 2);
  await set("sub-visibility", false);
  await go(">", moved);
  expect(await languages()).toEqual(["fre", null]);
  // Ready for the key that shows them.
  await set("sub-visibility", true);
  expect(await languages()).toEqual(["fre", "eng"]);
  await set("sub-visibility", false);
  await go("<", same);
  expect(await languages()).toEqual(["fre", null]);
});

test("an episode loaded ahead has the languages chosen before, and plays from what it holds", async () => {
  await cast([first], 1);
  await set("aid", 2);
  await set("sid", 2);
  // mpv only tells it holds all of the new tracks past the next keyframe, 10 seconds after the first.
  await players.seek(11);
  expect(players.add(request(ahead))).toBe(true);
  await until("some of it", () => server.sent[ahead.path]! > 1_000_000);
  await settled(() => server.sent[ahead.path]!);
  const asked = server.requests.length;
  await go(">", ahead);
  expect(await languages()).toEqual(["jpn", "eng"]);
  expect(server.requests.slice(asked).filter((r) => r.path === ahead.path && r.from < ahead.size / 3)).toEqual([]);
});

test("languages chosen once an episode is loaded ahead apply to it all the same, from its beginning", async () => {
  await cast([first], 1);
  const asked = server.requests.length;
  expect(players.add(request(ahead))).toBe(true);
  await until("the next to load", () => server.requests.length > asked);
  await Bun.sleep(500);
  await set("aid", 2);
  await set("sid", 2);
  await go(">", ahead);
  expect(await languages()).toEqual(["jpn", "eng"]);
  expect(Number((await players.status()).position)).toBeLessThan(3);
});

test("an episode is told to look for subtitles when those showing before had been fetched", async () => {
  const shown: [string, boolean | undefined][] = [];
  const noting = (episode: Episode) => request(episode, { onShown: (search) => shown.push([episode.path, search]) });
  await cast([first]);
  for (const episode of [without, same]) players.add(noting(episode));
  await players.addSubtitle(fetched, "from the page", "en");
  await go(">", without);
  // Nothing was found for that one.
  await go(">", same);
  // Found in the stream meanwhile, and shown.
  await go("<", without);
  await set("sub-visibility", false);
  await go(">", same);
  await until("the last one to be told", () => shown.length === 4);
  expect(shown).toEqual([[without.path, true], [same.path, true], [without.path, true], [same.path, false]]);
});

test("fetched subtitles are still there when their episode is returned to, and nothing is looked for", async () => {
  const shown: unknown[] = [];
  await cast([first]);
  expect(await players.play(request(first, { onShown: (search) => shown.push(search) }))).toEqual({ ok: true });
  players.add(request(same));
  await playing(first);
  await players.addSubtitle(fetched, "from the page", "en");
  await go(">", same);
  await go("<", first);
  await until("the return to be told", () => shown.length === 2);
  expect(shown).toEqual([undefined, false]);
  expect((await players.subtitleTracks()).find((t) => t.selected)?.title).toBe("from the page");
});

test("subtitles found during a swap are not added to the next episode, which has its own search", async () => {
  const [one, two] = [plain[0]!, plain[1]!];
  await cast([one]);
  const subtitles = new Subtitles(players, { language: subtitleLanguage("en"), directory: server.directory, python: "none", accountFile: "none" });
  let asked = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      if (req.url.endsWith("/late.srt")) {
        asked = true;
        await held;
      }
      return new Response(dialogue());
    },
  });
  const searches: unknown[] = [];
  const withFiles = (episode: Episode, ...names: string[]) =>
    request(episode, {
      onShown: async (look) => {
        const files = names.map((name) => ({ url: `${site.url}${name}`, headers: {} }));
        await subtitles.reset({ page: { url: "https://series.example", title: "Series" }, files, duration: 30 });
        if (look) searches.push(await subtitles.next(undefined, false));
      },
    });
  expect(await players.play(withFiles(one, "late.srt", "one.srt"))).toEqual({ ok: true });
  players.add(withFiles(two, "two.srt"));
  await playing(one);
  const fromPage = { ok: true as const, source: "from the page" };
  expect(await subtitles.next()).toEqual(fromPage);

  const late = subtitles.next().catch(String);
  await until("the search", () => asked);
  server.rates.set(two.path, 0);
  const swapped = players.move("next");
  await until("the next episode to open", () => server.requests.some((r) => r.path === two.path));
  answer();
  await Bun.sleep(300);
  server.rates.clear();
  expect(await swapped).toEqual({ ok: true });
  expect(await late).toEqual({ ok: false, error: "The video changed during the search" });
  await until("its own search", () => searches.length);
  expect(searches).toEqual([fromPage]);
  const files = (await players.subtitleTracks()).map((t) => t["external-filename"]);
  expect(files).toEqual([join(server.directory, `page-${Bun.hash(`${site.url}two.srt`).toString(36)}.srt`)]);
  site.stop(true);
});
