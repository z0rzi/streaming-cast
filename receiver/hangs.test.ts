import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askMpv, EpisodeServer, mpvRunning, until } from "./episodes.fixture.ts";
import { Players } from "./players.ts";

setDefaultTimeout(60_000);

const server = new EpisodeServer();
const episodes = [1, 2].map((n) => server.add(`s01e0${n}.mkv`, 30));
const requestOf = (n: number, more = {}) => ({ url: episodes[n - 1]!.url, title: `Episode ${n}`, resolvePage: false, ...more });
const neverExits = join(server.directory, "never-exits.lua");
writeFileSync(neverExits, `mp.register_event("shutdown", function() while true do end end)`);
const running = () => mpvRunning(server.directory);

let players: Players;
/** Casts the first episode. */
async function cast(...extraArgs: string[]) {
  players = new Players(server.directory, {
    ytdlSubtitles: "en",
    extraArgs: ["--no-config", "--really-quiet", "--vo=null", "--ao=null", ...extraArgs],
    bufferBytes: 1024 ** 3,
    bufferDirectory: server.directory,
    episodesAhead: 0,
    comfortable: { from: 300, under: 120 },
  });
  expect(await players.play(requestOf(1))).toEqual({ ok: true });
}
/** Hangs the only mpv there is, as far as the receiver can tell. */
function freeze() {
  const [pid, ...others] = running();
  expect(others).toEqual([]);
  process.kill(pid!, "SIGSTOP");
  return pid!;
}
const secondsFor = async (work: Promise<unknown>) => {
  const from = Date.now();
  await work;
  return (Date.now() - from) / 1000;
};
const playing = (title: string) =>
  until(`${title} to play`, async () => {
    const status = await players.status();
    return status.state === "playing" && status.title === title && Number(status.position) > 0.2;
  });

/** Presses a key in the window of the player started last. */
const press = (key: string) => {
  const last = readdirSync(server.directory).filter((name) => name.endsWith(".sock")).sort().at(-1)!;
  return askMpv(join(server.directory, last), "keypress", key).catch(() => {});
};

afterEach(async () => {
  // Those a failed test left frozen would never exit.
  for (const pid of running()) process.kill(pid, "SIGKILL");
  await players.stop();
  server.rates.clear();
  server.forget();
});
afterAll(() => server.close());

test("stop ends an mpv that hangs, and a new cast plays after it", async () => {
  await cast();
  freeze();
  expect(await secondsFor(players.stop())).toBeLessThan(5);
  expect(running()).toEqual([]);
  expect(await players.play(requestOf(2))).toEqual({ ok: true });
  await playing("Episode 2");
});

test("a cast sent to an mpv that hangs is refused, and the next one plays", async () => {
  await cast();
  freeze();
  const refused = players.play(requestOf(2));
  expect(await secondsFor(refused)).toBeLessThan(20);
  expect(await refused).toEqual({ ok: false, error: "mpv show-text: no answer in 15 s" });
  expect(running()).toEqual([]);
  expect(await players.play(requestOf(2))).toEqual({ ok: true });
  await playing("Episode 2");
});

test("an mpv that hung for a while is listened to again once it answers", async () => {
  await cast();
  const pid = freeze();
  await expect(players.seek(5)).rejects.toThrow("no answer in 15 s");
  // At once, as it still hangs.
  await expect(players.togglePause()).rejects.toThrow("no answer in 15 s");
  process.kill(pid, "SIGCONT");
  await playing("Episode 1");
  await players.togglePause();
  expect((await players.status()).state).toBe("paused");
});

test("the next episode takes the place of an mpv that hangs", async () => {
  await cast();
  players.add(requestOf(2));
  const frozen = freeze();
  const moved = players.move("next");
  expect(await secondsFor(moved)).toBeLessThan(25);
  expect(await moved).toEqual({ ok: true });
  await playing("Episode 2");
  expect(running()).not.toContain(frozen);
});

test("a swap that fails in an unforeseen way stops the list, and a new cast plays after it", async () => {
  await cast();
  const fails = () => {
    throw new Error("unforeseen");
  };
  players.add(requestOf(2, { onShown: fails }));
  expect(await players.move("next")).toEqual({ ok: false, error: "The swap failed: unforeseen" });
  await players.swapped();
  expect(running()).toEqual([]);
  expect(await players.status()).toEqual({ state: "idle" });
  expect(await players.move("next")).toEqual({ ok: false, error: "Nothing is playing" });
  expect(await players.play(requestOf(1))).toEqual({ ok: true });
  await playing("Episode 1");
});

test("an mpv that hangs after its owner quits is ended", async () => {
  await cast(`--script=${neverExits}`);
  await press("q");
  await until("no mpv", () => !running().length, 5);
  expect(await players.status()).toEqual({ state: "idle" });
});

test("an owner who quits during a swap ends everything, even when mpv hangs while it exits", async () => {
  await cast(`--script=${neverExits}`);
  // The next episode stays opening.
  server.rates.set(episodes[1]!.path, 0);
  players.add(requestOf(2));
  const moved = players.move("next");
  await until("the next player", () => running().length === 2);
  await until("its episode asked", () => server.requests.some((r) => r.path === episodes[1]!.path && !r.again));
  await press("q");
  expect(await moved).toEqual({ ok: false, error: "Stopped, or replaced by another cast" });
  await until("no mpv", () => !running().length, 8);
  expect(await players.status()).toEqual({ state: "idle" });
});
