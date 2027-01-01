import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { askMpv, EpisodeServer, mpvRunning, settled, until } from "./episodes.fixture.ts";
import { Player } from "./player.ts";
import { Players } from "./players.ts";

setDefaultTimeout(90_000);

const server = new EpisodeServer();
/** 200 seconds each, and about 24 MB. */
const episodes = [1, 2, 3, 4, 5].map((n) => server.add(`s01e0${n}.mkv`, 200));
const PLAYBACK = episodes[0]!.size / 200;
const sockets = join(server.directory, "sockets");
mkdirSync(sockets);

let players: Players;
/** Casts the first episode, then adds `others` after it. */
async function cast(others: number, episodesAhead = 4) {
  players = new Players(sockets, {
    ytdlSubtitles: "en",
    // Files stand for the screen.
    extraArgs: ["--no-config", "--really-quiet", "--vo=image", `--vo-image-outdir=${join(server.directory, "pictures")}`, "--ao=null"],
    bufferBytes: 1024 ** 3,
    bufferDirectory: server.directory,
    episodesAhead,
    comfortable: { from: 30, under: 12 },
  });
  expect(await players.play(requestOf(1))).toEqual({ ok: true });
  for (let n = 2; n <= 1 + others; n++) expect(players.add(requestOf(n))).toBe(true);
}
const requestOf = (n: number) => ({ url: episodes[n - 1]!.url, title: `Episode ${n}`, resolvePage: false });

/** A property of an mpv, or null when it has none. One that is busy can refuse a connection for a moment. */
async function property(socket: string, name: string, tries = 20): Promise<any> {
  try {
    return await askMpv(socket, "get_property", name);
  } catch (e) {
    if ((e as Error).message === "property unavailable" || !existsSync(socket) || !tries) return null;
    await Bun.sleep(20);
    return property(socket, name, tries - 1);
  }
}
/** What each mpv says of itself. */
async function look() {
  const all = await Promise.all(
    readdirSync(sockets).map(async (name) => {
      const socket = join(sockets, name);
      const vo = JSON.stringify(await property(socket, "options/vo"));
      return {
        socket,
        onScreen: Boolean(vo?.includes("image")),
        pid: Number(await property(socket, "pid")),
        paused: await property(socket, "pause"),
        position: await property(socket, "time-pos"),
        path: await property(socket, "path"),
        ahead: Number((await property(socket, "demuxer-cache-duration")) ?? 0),
      };
    }),
  );
  return { all, onScreen: all.find((p) => p.onScreen)!, hidden: all.filter((p) => !p.onScreen) };
}
/** Seconds fetched by the player of each episode, 0 while none has it open. */
async function fetchedOf(...numbers: number[]) {
  const { all } = await look();
  return numbers.map((n) => all.find((p) => p.path === episodes[n - 1]!.url)?.ahead ?? 0);
}
const fetched = async (n: number) => (await fetchedOf(n))[0]!;
const asked = (n: number) => server.requests.filter((r) => r.path === episodes[n - 1]!.path);
const press = async (key: string) => askMpv((await look()).onScreen.socket, "keypress", key);
const playing = (n: number) =>
  until(`episode ${n} to play`, async () => {
    const { state, title, position } = await players.status();
    return state === "playing" && title === `Episode ${n}` && Number(position) > 0.2;
  }, 20);
const position = async () => Number((await players.status()).position);

/** The same in MP4, with the sound as sites encode it. */
const mp4 = server.add("s01e02.mp4", 200);

afterEach(async () => {
  await players.stop();
  await until("no mpv", () => !mpvRunning(server.directory).length);
  server.rates.clear();
  server.refused.clear();
  server.forget();
});
afterAll(() => server.close());

test("the episodes sent get hidden players, which fetch nothing until the episode on screen is comfortable", async () => {
  server.rates.set(episodes[0]!.path, 4 * PLAYBACK);
  await cast(4);
  await until("five players", async () => (await look()).all.filter((p) => p.pid).length === 5);
  await until("four of them hidden", async () => (await look()).hidden.length === 4);
  for (const { paused, position } of (await look()).hidden) expect([paused, position ?? 0]).toEqual([true, 0]);

  let before = 0;
  while (!asked(2).length) {
    before = await fetched(1);
    await Bun.sleep(50);
  }
  // Seen just before, or just after, the first request.
  expect(before).toBeGreaterThan(27);
  expect([3, 4, 5].flatMap(asked)).toEqual([]);
});

test("once started, loading ahead goes on until the episode on screen is short, then waits for it again", async () => {
  const [first, second] = episodes.map((e) => e.path);
  server.rates.set(first!, 20 * PLAYBACK);
  server.rates.set(second!, 2 * PLAYBACK);
  await cast(1);
  await until("loading ahead", async () => (await fetched(2)) > 3, 20);
  server.rates.set(first!, 0);
  let last = -1;
  await until("all that was sent to be read", async () => {
    const now = await fetched(1) + (await position());
    const same = Math.abs(now - last) < 0.2;
    last = now;
    await Bun.sleep(300);
    return same;
  });

  await players.seek((await fetched(1)) - 20);
  await until("the seek", async () => (await fetched(1)) < 21);
  const between = await fetched(2);
  await until("more loaded ahead between the two marks", async () => (await fetched(2)) > between + 2);
  expect(await fetched(1)).toBeGreaterThan(12);

  await until("the episode on screen to be short", async () => (await fetched(1)) < 11, 20);
  await Bun.sleep(700);
  const held = await fetched(2);
  expect(held).toBeLessThan(49);
  await Bun.sleep(1500);
  expect(await fetched(2)).toBeCloseTo(held, 1);

  server.rates.set(first!, Infinity);
  await until("loading ahead again", async () => (await fetched(2)) > held + 2, 20);
});

test("one episode loads at a time, each to a quarter, then each to a half, and no further", async () => {
  for (const n of [2, 3, 4]) server.rates.set(episodes[n - 1]!.path, 40 * PLAYBACK);
  await cast(3);
  // None starts its turn before the one of the turn before has done its own.
  const turns = [25, 50].flatMap((percent) => [0, 1, 2].map((which) => ({ which, from: percent === 25 ? 0 : 53, to: 2 * percent - 1 })));
  let before = [0, 0, 0];
  await until("a half of each", async () => {
    const now = await fetchedOf(2, 3, 4);
    for (const [i, { which, from }] of turns.entries()) {
      // Started in the look before: this one is then late enough for the turn before to be seen done.
      if (i && before[which]! > from) expect(now[turns[i - 1]!.which]).toBeGreaterThanOrEqual(turns[i - 1]!.to);
    }
    before = now;
    return now.every((ahead) => ahead >= 99);
  }, 60);
  expect(server.requests.filter((r) => r.again && r.path !== episodes[0]!.path)).toEqual([]);
  await settled(() => server.sent[episodes[3]!.path]!);
  for (const n of [2, 3, 4]) expect(await fetched(n)).toBeLessThan(106);
});

for (const [kind, second] of [["Matroska", episodes[1]!], ["MP4", mp4]] as const) {
  test(`an episode loaded ahead plays from what it holds (${kind})`, async () => {
    await cast(0);
    expect(players.add({ ...requestOf(2), url: second.url })).toBe(true);
    const held = async () => (await look()).hidden[0]?.ahead ?? 0;
    await until("a half of it", async () => (await held()) >= 99, 30);
    const served = await settled(() => server.sent[second.path]!);
    const before = server.requests.length;
    server.rates.set(second.path, 0);
    await press(">");
    await playing(2);
    expect(await position()).toBeLessThan(5);
    await players.seek(80);
    await until("the picture to move in its first half", async () => (await position()) > 81);
    const again = server.requests.slice(before).filter((r) => r.path === second.path && r.from < second.size / 2);
    expect(again).toEqual([]);
    expect(server.sent[second.path]!).toBeLessThan(served + 100_000);
  });
}

test("an episode reached before its player fetched anything plays from its beginning", async () => {
  server.rates.set(episodes[0]!.path, 2 * PLAYBACK);
  await cast(1);
  expect(asked(2)).toEqual([]);
  // Its mpv is still starting.
  await press(">");
  await playing(2);
  expect(await position()).toBeLessThan(5);
  expect((await look()).all.length).toBe(2);
});

test("a hidden player that dies, or whose episode is refused, leaves the others loading", async () => {
  server.refused.add(episodes[2]!.path);
  for (const n of [2, 4]) server.rates.set(episodes[n - 1]!.path, 10 * PLAYBACK);
  await cast(3);
  await until("the nearest to load", async () => (await fetched(2)) > 5, 20);
  process.kill((await look()).hidden.find((p) => p.path === episodes[1]!.url)!.pid, "SIGKILL");
  await until("the last one to load", async () => (await fetched(4)) > 5, 20);
  expect((await look()).all.length).toBe(2);

  server.refused.clear();
  for (const n of [2, 3]) {
    await press(">");
    await playing(n);
    expect(await position()).toBeLessThan(5);
  }
});

test("the player kept for previous does not load", async () => {
  server.rates.set(episodes[0]!.path, 8 * PLAYBACK);
  server.rates.set(episodes[2]!.path, 10 * PLAYBACK);
  await cast(2);
  // Left before all of it is fetched, when the next one holds enough to be comfortable at once.
  await until("a quarter of the next", async () => (await fetched(2)) >= 50, 30);
  await press(">");
  await playing(2);
  const kept = await fetched(1);
  expect(kept).toBeLessThan(190);
  const loaded = await fetched(3);
  await until("the one after to load", async () => (await fetched(3)) > loaded + 10, 20);
  expect(await fetched(1)).toBeLessThan(kept + 0.1);
});

test("an episode further than the number loaded ahead gets its player when it comes near", async () => {
  await cast(2, 1);
  await until("the next to load", async () => (await fetched(2)) > 5, 20);
  expect((await look()).all.length).toBe(2);
  await press(">");
  await playing(2);
  await until("the one after to load", async () => (await fetched(3)) > 5, 20);
  await players.stop();
  await until("no mpv", () => !mpvRunning(server.directory).length);
});

test("a stop right after an episode was sent leaves no mpv running", async () => {
  await cast(0);
  expect(players.add(requestOf(2))).toBe(true);
  await players.stop();
  await Bun.sleep(1000);
  expect(mpvRunning(server.directory)).toEqual([]);
});

test("a player told to close never starts an mpv again", async () => {
  const start = () => {
    const options = { ytdlSubtitles: "en", extraArgs: ["--no-config", "--really-quiet", "--vo=null", "--ao=null"], bufferBytes: 1024 ** 3 };
    const player = new Player(join(sockets, "alone.sock"), { ...options, bufferDirectory: server.directory, hidden: true });
    return { player, started: player.start().then(() => true, () => false) };
  };
  const ready = start();
  expect(await ready.started).toBe(true);
  await ready.player.close();
  await expect(ready.player.play(requestOf(1))).rejects.toThrow();

  const starting = start();
  const closed = starting.player.close();
  await expect(starting.player.play(requestOf(1))).rejects.toThrow();
  await closed;
  expect(await starting.started).toBe(false);
  await Bun.sleep(300);
  expect(mpvRunning(server.directory)).toEqual([]);
});

test("a new cast ends every hidden player", async () => {
  await cast(3);
  await until("the next to load", async () => (await fetched(2)) > 5, 20);
  expect(await players.play(requestOf(5))).toEqual({ ok: true });
  await playing(5);
  expect(mpvRunning(server.directory).length).toBe(1);
});
