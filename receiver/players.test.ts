import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { EpisodeServer, settled, until } from "./episodes.fixture.ts";
import { Player } from "./player.ts";
import { Players } from "./players.ts";

setDefaultTimeout(60_000);

const MB = 1_000_000;
const NO_OUTPUT = ["--no-config", "--really-quiet", "--vo=null", "--ao=null"];

const server = new EpisodeServer();
const episode = server.add("episode.mkv", 200);
const opened: (() => Promise<unknown>)[] = [];
let sockets = 0;

const options = (extraArgs = NO_OUTPUT, bufferBytes = 3 * 1024 ** 3) => ({
  ytdlSubtitles: "en",
  extraArgs,
  bufferBytes,
  bufferDirectory: server.directory,
  episodesAhead: 0,
  comfortable: { from: 300, under: 120 },
});
const socketPath = () => join(server.directory, `mpv-${++sockets}.sock`);
function start(hidden: boolean, settings = options()) {
  const player = new Player(socketPath(), { ...settings, hidden });
  opened.push(() => player.close());
  return player;
}
function startPlayers(settings = options()) {
  const players = new Players(server.directory, settings);
  opened.push(() => players.stop());
  return players;
}
const play = (player: { play: Player["play"] }, { url } = episode, at = 0) => player.play({ url, start: at, resolvePage: false });
const position = async (player: { status: Player["status"] }) => Number((await player.status()).position ?? 0);

afterEach(async () => {
  await Promise.all(opened.splice(0).map((close) => close()));
  server.rate = Infinity;
});
afterAll(() => server.close());

test("a hidden player has no picture and no sound, is paused, and fetches by itself", async () => {
  // Files stand for the screen and the speakers, as null outputs leave no trace to look at.
  const pictures = join(server.directory, "pictures");
  const sound = join(server.directory, "sound.wav");
  const toFiles = ["--no-config", "--really-quiet", "--vo=image", `--vo-image-outdir=${pictures}`, "--ao=pcm", `--ao-pcm-file=${sound}`];
  const player = start(true, options(toFiles));
  server.rate = 2 * MB;
  expect(await play(player)).toEqual({ ok: true });
  await until("3 MB fetched", () => server.sent[episode.path]! > 3 * MB);
  expect(await player.status()).toMatchObject({ state: "paused", position: 0 });
  expect([existsSync(pictures), existsSync(sound)]).toEqual([false, false]);

  await player.show();
  await until("a picture and sound", () => existsSync(pictures) && readdirSync(pictures).length > 0 && existsSync(sound));
  expect((await player.status()).state).toBe("playing");
});

test("a hidden player fetches nothing while its loading is held, and fetches again once resumed", async () => {
  const player = start(true);
  server.rate = 4 * MB;
  const sent = () => server.sent[episode.path]!;
  const before = server.sent[episode.path] ?? 0;
  await play(player);
  await until("2 MB fetched", () => sent() > before + 2 * MB);
  await player.holdLoading();
  // What the system had already accepted for mpv still leaves the server.
  const held = await settled(sent);
  const { ahead } = await player.buffered();
  expect(held).toBeLessThan(before + episode.size);
  await Bun.sleep(1500);
  expect(sent()).toBe(held);
  expect((await player.buffered()).ahead).toBeCloseTo(ahead, 1);

  await player.resumeLoading();
  await until("more fetched", () => sent() > held);
  expect(await player.status()).toMatchObject({ state: "paused", position: 0 });
});

for (const kind of ["mkv", "mp4", "m3u8"]) {
  test(`a hidden player whose loading is held and resumed fetches nothing twice (${kind})`, async () => {
    const { url } = server.add(`held.${kind}`, 200);
    const player = start(true);
    // Slow enough to be held, the first time, before mpv has fetched up to a second keyframe.
    server.rate = MB / 2;
    await player.holdLoading();
    expect(await play(player, { ...episode, url })).toEqual({ ok: true });
    const opening = server.requests.length;
    await player.resumeLoading(30);
    await player.holdLoading();
    await Bun.sleep(1000);
    server.rate = 20 * MB;
    for (const limit of [9, 30, 52, 102]) {
      await player.resumeLoading(limit);
      await until(`${limit} seconds`, async () => (await player.buffered()).ahead > limit - 1);
      await player.holdLoading();
      expect((await player.buffered()).ahead).toBeLessThan(Math.max(limit, 20) + 5);
    }
    const { state, position: at } = await player.status();
    expect(state).toBe("paused");
    expect(Number(at)).toBeLessThan(0.03);
    await player.show();
    await until("the picture to move", async () => (await position(player)) > 0.5);
    expect(await position(player)).toBeLessThan(3);
    expect(server.requests.slice(opening).filter((r) => r.again)).toEqual([]);
  });
}

test("a player given the screen plays from what it holds, and keeps it when it gives the screen back", async () => {
  const player = start(true);
  await play(player);
  await until("the whole episode", async () => (await player.buffered()).toEnd);
  const asked = server.requests.length;

  await player.show();
  await until("the picture to move", async () => (await position(player)) > 0.5);
  await player.seek(60);
  await until("the picture to move after a seek", async () => (await position(player)) > 61);
  await player.hide();
  const left = await position(player);
  await Bun.sleep(500);
  expect(await player.status()).toMatchObject({ state: "paused", position: left });
  await player.show();
  await until("the picture to move again", async () => (await position(player)) > left + 0.5);
  expect(server.requests.length).toBe(asked);
});

test("a player given the screen while its loading is held fetches again", async () => {
  const player = start(true);
  server.rate = MB;
  await play(player);
  await player.holdLoading();
  const { ahead } = await player.buffered();
  await player.show();
  await until("more fetched ahead", async () => (await player.buffered()).ahead > ahead + 10);
});

test("a player says how far it is buffered, and how long its episode is", async () => {
  const player = start(true);
  expect(await player.buffered()).toEqual({ ahead: 0, toEnd: false, full: false, length: null });
  server.rate = MB;
  await play(player, episode, 50);
  await until("some of it", async () => (await player.buffered()).ahead > 5);
  const some = await player.buffered();
  expect(some.toEnd).toBe(false);
  expect(some.length).toBeCloseTo(200, 0);

  server.rate = Infinity;
  await until("the end", async () => (await player.buffered()).toEnd);
  // From 50 s to the end, at 200 s.
  expect(Math.abs((await player.buffered()).ahead - 150)).toBeLessThan(2);
});

test("pausing lets the whole of a big episode load, and seeking back fetches nothing", async () => {
  // mpv alone stops at 150 MB.
  const big = server.add("big.mkv", 130, { heavy: true });
  expect(big.size).toBeGreaterThan(180 * MB);
  const players = startPlayers();
  server.rate = 4 * MB;
  await play(players, big);
  await until("the picture to move", async () => (await position(players)) > 3);
  await players.togglePause();
  server.rate = Infinity;
  await until("the end fetched", () => server.sent[big.path] === big.size, 30);
  const asked = server.requests.length;
  await players.seek(-2);
  await players.togglePause();
  const back = await position(players);
  await until("the picture to move after the seek", async () => (await position(players)) > back + 0.5);
  await players.seek(110);
  await until("the picture to move near the end", async () => (await position(players)) > 110);
  expect(server.requests.length).toBe(asked);
});

test("a player holds no more than it may, and still plays what follows", async () => {
  const long = server.add("long.mkv", 100, { heavy: true });
  const limit = 64 * MB;
  const players = startPlayers(options(NO_OUTPUT, limit));
  server.rate = 30 * MB;
  await play(players, long);
  await players.togglePause();
  const sent = await settled(() => server.sent[long.path]!);
  // The system accepts some megabytes more for mpv than it reads.
  expect(sent).toBeGreaterThan(limit / 2);
  expect(sent).toBeLessThan(limit + 20 * MB);
  await players.seek(85);
  await players.togglePause();
  await until("the picture to move past the limit", async () => (await position(players)) > 86);
});

test("a video starts without waiting, and after a stall waits for 20 seconds of it", async () => {
  const player = start(false);
  // Twice what playing needs: 20 seconds of video would take 10.
  server.rate = (2 * episode.size) / 200;
  const asked = Date.now();
  await play(player);
  await until("the picture to move", async () => (await position(player)) > 0.5, 6);
  expect(Date.now() - asked).toBeLessThan(6000);
  await player.seek(150);
  await until("the picture to move after a seek further than the buffer", async () => (await position(player)) > 157, 15);

  server.rate = 0;
  let stalled = -1;
  await until("a stall", async () => {
    const last = stalled;
    stalled = await position(player);
    await Bun.sleep(400);
    return stalled === last;
  }, 30);
  server.rate = MB;
  await until("the picture to move again", async () => (await position(player)) > stalled + 0.1, 20);
  expect((await player.buffered()).ahead).toBeGreaterThan(18);
});

test("stop ends the video, and another one can be played after it", async () => {
  const players = startPlayers();
  expect(await players.status()).toEqual({ state: "idle" });
  await play(players);
  await players.stop();
  await until("nothing playing", async () => (await players.status()).state === "idle");
  expect(await play(players)).toEqual({ ok: true });
  expect((await players.status()).state).toBe("playing");
});

test("the addresses still of use are told once a cast has the screen or failed, not when another overtakes it", async () => {
  const players = startPlayers();
  const told: string[][] = [];
  players.onCastSettled = (addresses) => void told.push(addresses);
  const [second, third, next] = ["second.mkv", "third.mkv", "next.mkv"].map((name) => server.add(name, 30));
  await play(players);
  expect(told).toEqual([[episode.url]]);

  const overtaken = play(players, second);
  const last = play(players, third);
  // Sent while the cast is under way.
  players.add({ url: next!.url, resolvePage: false });
  expect((await overtaken).ok).toBe(false);
  // The first video may still be on screen.
  expect(told.length).toBe(1);
  expect(await last).toEqual({ ok: true });
  expect(told.slice(1)).toEqual([[third!.url, next!.url]]);

  expect((await play(players, { ...episode, url: `${episode.url}.missing` })).ok).toBe(false);
  expect(told.slice(2)).toEqual([[]]);
});
