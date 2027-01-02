import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askMpv, EpisodeServer, mpvRunning, playerOptions, playing, settled, until } from "./episodes.fixture.ts";
import { Players } from "./players.ts";

setDefaultTimeout(60_000);

const server = new EpisodeServer();
const episodes = [1, 2, 3].map((n) => server.add(`s01e0${n}.mkv`, 30, { qualities: 2 }));
/** In two of the ways sites serve them. */
const others = ["s01e01.mp4", "s01e01.m3u8"].map((name) => server.add(name, 30));
const unshown = server.add("unshown.mkv", 30);
const sockets = join(server.directory, "sockets");
mkdirSync(sockets);

// Files stand for the screen. Each mpv notes how many others hold it at the moment it gets it,
// and takes its time to exit, so that one which did not wait for it is caught.
const pictures = join(server.directory, "pictures");
const takes = join(server.directory, "takes");
const screen = join(server.directory, "screen.lua");
writeFileSync(
  screen,
  `local utils = require "mp.utils"
  local directory, me = "${server.directory}", tostring(utils.getpid())
  mp.observe_property("current-vo", "string", function(_, output)
    if output ~= "image" then return os.remove(directory .. "/holds-" .. me) end
    local others = 0
    for _, name in ipairs(utils.readdir(directory, "files")) do
      local pid = name:match("^holds%-(%d+)$")
      if pid and pid ~= me and utils.file_info("/proc/" .. pid) then others = others + 1 end
    end
    io.open(directory .. "/holds-" .. me, "w"):close()
    local log = io.open("${takes}", "a")
    log:write(others .. "\\n")
    log:close()
  end)
  -- The episodes of this name never get the screen.
  mp.add_hook("on_load", 50, function()
    if mp.get_property("path"):find("unshown") then mp.set_property("vo-image-outdir", "/proc/none/pictures") end
  end)
  mp.register_event("shutdown", function() os.execute("sleep 0.5") end)`,
);

let players: Players;
function startPlayers() {
  rmSync(takes, { force: true });
  players = new Players(sockets, playerOptions(server.directory, {
    extraArgs: ["--no-config", "--really-quiet", "--vo=image", `--vo-image-outdir=${pictures}`, "--ao=null", `--script=${screen}`],
    // Each episode streams when reached: hidden.test.ts has those loaded ahead.
    episodesAhead: 0,
  }));
}
const requestOf = (n: number, more = {}) => ({ url: episodes[n - 1]!.url, title: `Episode ${n}`, resolvePage: false, ...more });
/** Casts the first episode, and adds as many as asked after it. */
async function cast(others: number, start = 0) {
  startPlayers();
  expect(await players.play(requestOf(1, { start }))).toEqual({ ok: true });
  for (let n = 2; n <= 1 + others; n++) expect(players.add(requestOf(n))).toBe(true);
}
/** The sockets of the players, by whether they have the screen. */
async function playerSockets() {
  const all = { onScreen: [] as string[], hidden: [] as string[] };
  for (const name of readdirSync(sockets)) {
    const output = await askMpv(join(sockets, name), "get_property", "current-vo").catch(() => "none");
    all[output === "image" ? "onScreen" : "hidden"].push(join(sockets, name));
  }
  return all;
}
async function onScreen() {
  const { onScreen } = await playerSockets();
  expect(onScreen.length).toBe(1);
  return onScreen[0]!;
}
/** Asks the player on screen. */
const ask = async (...command: unknown[]) => askMpv(await onScreen(), ...command);
/** The text on the picture cannot be read back: notes what is asked to be shown. */
function noteMessages() {
  const shown: string[] = [];
  const message = players.message.bind(players);
  players.message = (text, seconds) => (shown.push(text), message(text, seconds));
  return shown;
}
const position = async () => Number((await players.status()).position);
const press = async (...keys: string[]) => {
  const socket = await onScreen();
  await Promise.all(keys.map((key) => askMpv(socket, "keypress", key)));
};
const nothingLeft = async () => {
  await until("no mpv", () => !mpvRunning(server.directory).length);
  expect(await players.status()).toEqual({ state: "idle" });
  expect(players.add(requestOf(3))).toBe(false);
  expect(readdirSync(sockets)).toEqual([]);
};

afterEach(async () => {
  await players.stop();
  server.rate = Infinity;
  server.rates.clear();
  server.refused.clear();
  server.expiresAt.clear();
});
afterAll(() => server.close());

test("next swaps to the episode after, from its beginning, once the screen is released", async () => {
  await cast(2, 12);
  await playing(players, "Episode 1");
  expect(await ask("get_property", "playlist-count")).toBe(1);
  await press(">");
  await playing(players, "Episode 2");
  expect(Number((await players.status()).position)).toBeLessThan(5);
  expect(await ask("get_property", "playlist-count")).toBe(1);
  expect(readFileSync(takes, "utf8")).toBe("0\n0\n");
});

test("an episode that ends is followed by the next, and the last one closes the screen", async () => {
  await cast(1, 28);
  await playing(players, "Episode 2");
  await players.seek(28);
  await nothingLeft();
  expect(readFileSync(takes, "utf8")).toBe("0\n0\n");
});

test("next on the last episode says so and changes nothing", async () => {
  await cast(1);
  await press(">");
  await playing(players, "Episode 2");
  await players.seek(10);
  const pid = await ask("get_property", "pid");
  const shown = noteMessages();
  await press(">");
  await until("a message", () => shown.length);
  expect(shown).toEqual(["There is no next episode"]);
  await Bun.sleep(300);
  expect(await ask("get_property", "pid")).toBe(pid);
  expect(await players.status()).toMatchObject({ state: "playing", title: "Episode 2" });
  expect(Number((await players.status()).position)).toBeGreaterThan(9);
});

test("next pressed twice ends two episodes further", async () => {
  await cast(2);
  await playing(players, "Episode 1");
  await press(">", ">");
  await playing(players, "Episode 3");
  expect(readFileSync(takes, "utf8")).toMatch(/^(0\n){2,3}$/);
});

test("after two swaps, the controls and the keys act on the player on screen", async () => {
  await cast(2);
  let subtitleKeys = 0;
  players.onSubtitleKey = () => subtitleKeys++;
  await press(">");
  await playing(players, "Episode 2");
  await press(">");
  await playing(players, "Episode 3");

  await players.togglePause();
  expect((await players.status()).state).toBe("paused");
  await players.seek(15);
  await until("the seek", async () => Number((await players.status()).position) > 14);
  await press("Alt+j");
  await until("the subtitle key", () => subtitleKeys === 1);
  expect(await ask("get_property", "vid")).toBe(1);
  await press("_");
  await until("the other quality", async () => (await ask("get_property", "vid")) === 2);
  await players.stop();
  await nothingLeft();
});

test("a new cast plays alone, with a list of its own", async () => {
  await cast(2);
  await press(">");
  await playing(players, "Episode 2");
  // yt-dlp is told to read the page: what the episodes needed is not kept.
  expect(await players.play(requestOf(3, { resolvePage: true, title: "A page" }))).toEqual({ ok: true });
  await playing(players, "A page");
  expect(await ask("get_property", "ytdl")).toBe(true);
  expect(mpvRunning(server.directory).length).toBe(1);
  await players.seek(28);
  await nothingLeft();
});

test("mpv closed by hand empties the list, and another cast can follow", async () => {
  await cast(2);
  await press("q").catch(() => {});
  await nothingLeft();
  expect(await players.play(requestOf(2))).toEqual({ ok: true });
  await playing(players, "Episode 2");
});

/** Asks for the next episode, which does not open. Returns the sockets of the player that leaves and of the one that arrives. */
async function hangingSwap() {
  await cast(2, 12);
  await playing(players, "Episode 1");
  const leaving = await onScreen();
  server.rates.set(episodes[1]!.path, 0);
  const answers = Promise.all([players.move("next"), players.move("next")]);
  const arriving = async () => {
    let socket: string | undefined;
    await until("the next episode to open", async () => {
      socket = readdirSync(sockets).map((name) => join(sockets, name)).find((path) => path !== leaving);
      return socket && (await askMpv(socket, "get_property", "path").catch(() => null));
    });
    return socket!;
  };
  return { leaving, arriving, answers };
}

for (const which of ["leaving", "arriving"] as const) {
  test(`mpv closed by hand during a swap, on the player ${which}, ends everything`, async () => {
    const { leaving, arriving, answers } = await hangingSwap();
    await askMpv(which === "leaving" ? leaving : await arriving(), "keypress", "q").catch(() => {});
    const stopped = { ok: false, error: "Stopped, or replaced by another cast" };
    expect(await answers).toEqual([stopped, stopped]);
    await nothingLeft();
  });
}

test("a player that crashes during a swap brings back the episode before", async () => {
  const { arriving, answers } = await hangingSwap();
  process.kill(Number(await askMpv(await arriving(), "get_property", "pid")), "SIGKILL");
  const failed = { ok: false, error: "Could not play the next episode: mpv was closed" };
  expect(await answers).toEqual([failed, failed]);
  await playing(players, "Episode 1");
  expect(await position()).toBeGreaterThan(11);
});

test("a control used during a swap acts on the next episode, and the one left stays paused where it was", async () => {
  for (const delay of [0, 1, 2, 4, 8, 16]) {
    await cast(1, 12);
    await playing(players, "Episode 1");
    const leaving = await onScreen();
    const moved = players.move("next");
    await Bun.sleep(delay);
    await Promise.all([players.togglePause(), players.seek(10)]);
    expect(await moved).toEqual({ ok: true });
    expect(await players.status()).toMatchObject({ state: "paused", title: "Episode 2" });
    await until("the seek", async () => (await position()) > 9);
    expect(await askMpv(leaving, "get_property", "pause")).toBe(true);
    expect(Number(await askMpv(leaving, "get_property", "time-pos"))).toBeLessThan(15);
    await players.stop();
  }
});

test("a stop or a new cast during a swap wins over it", async () => {
  for (const delay of [0, 30, 100, 200]) {
    await cast(1);
    await press(">");
    await Bun.sleep(delay);
    await players.stop();
    await Bun.sleep(300);
    await nothingLeft();

    await cast(1);
    await press(">");
    await Bun.sleep(delay);
    expect(await players.play(requestOf(3))).toEqual({ ok: true });
    await playing(players, "Episode 3");
    expect(mpvRunning(server.directory).length).toBe(1);
    expect(readFileSync(takes, "utf8")).toMatch(/^(0\n)+$/);
    await players.stop();
  }
});

test("previous right after a swap returns to where the episode was left, and fetches nothing again", async () => {
  // Slow enough not to hold all of it when it is left.
  server.rate = 400_000;
  await cast(1, 5);
  await until("some of it played", async () => (await position()) > 7);
  const left = await position();
  await press(">");
  await playing(players, "Episode 2");
  const path = episodes[0]!.path;
  const served = server.sent[path]!;
  const asked = server.requests.length;
  await press("<");
  await playing(players, "Episode 1");
  const back = await position();
  expect(back).toBeGreaterThan(left - 0.5);
  expect(back).toBeLessThan(left + 1.5);
  await until("the picture to move", async () => (await position()) > back + 1);
  expect(server.requests.slice(asked).filter((r) => r.path === path && r.from < served)).toEqual([]);
  expect(readFileSync(takes, "utf8")).toBe("0\n0\n0\n");
});

test("one player at most is kept for previous, and it fetches nothing", async () => {
  server.rate = 400_000;
  await cast(2);
  await playing(players, "Episode 1");
  await press(">");
  await playing(players, "Episode 2");
  await until("a player kept", async () => (await playerSockets()).hidden.length === 1);
  const sent = () => server.sent[episodes[0]!.path]!;
  const held = await settled(sent);
  await Bun.sleep(1000);
  expect(sent()).toBe(held);
  await press(">");
  await playing(players, "Episode 3");
  await until("the first player to exit", () => mpvRunning(server.directory).length === 2);
  await players.stop();
  await nothingLeft();
});

test("previous twice plays the earlier episode from its beginning, in a new player", async () => {
  await cast(2, 12);
  await playing(players, "Episode 1");
  const first = await ask("get_property", "pid");
  await press(">");
  await playing(players, "Episode 2");
  await press(">");
  await playing(players, "Episode 3");
  await press("<", "<");
  await playing(players, "Episode 1");
  expect(await position()).toBeLessThan(5);
  expect(await ask("get_property", "pid")).not.toBe(first);
});

test("previous still works when the player kept has died", async () => {
  await cast(1, 12);
  await playing(players, "Episode 1");
  const first = Number(await ask("get_property", "pid"));
  await press(">");
  await playing(players, "Episode 2");
  process.kill(first, "SIGKILL");
  await until("one player", () => readdirSync(sockets).length === 1);
  await press("<");
  await playing(players, "Episode 1");
  expect(await position()).toBeLessThan(5);
});

for (const { path, url } of [episodes[0]!, ...others]) {
  test(`${path} left at its end plays from its beginning when returned to, and is not fetched again`, async () => {
    startPlayers();
    expect(await players.play({ url, title: "Episode 1", resolvePage: false })).toEqual({ ok: true });
    players.add(requestOf(2));
    await playing(players, "Episode 1");
    await settled(() => server.requests.length);
    await players.seek(28);
    await playing(players, "Episode 2");
    const asked = server.requests.length;
    await press("<");
    await playing(players, "Episode 1");
    expect(await position()).toBeLessThan(5);
    expect(server.requests.slice(asked).filter((r) => r.path.startsWith("/s01e01"))).toEqual([]);
  });
}

test("previous on the episode cast says so and changes nothing", async () => {
  await cast(1, 12);
  await playing(players, "Episode 1");
  const pid = await ask("get_property", "pid");
  const shown = noteMessages();
  await press("<");
  await until("a message", () => shown.length);
  expect(shown).toEqual(["There is no previous episode"]);
  await Bun.sleep(300);
  expect(await ask("get_property", "pid")).toBe(pid);
  expect(await players.status()).toMatchObject({ state: "playing", title: "Episode 1" });
  expect(await position()).toBeGreaterThan(11);
});

test("an episode refused when asked for brings back the one before, which says why", async () => {
  await cast(1, 12);
  await playing(players, "Episode 1");
  server.refused.add(episodes[1]!.path);
  const shown = noteMessages();
  await press(">");
  await until("a message", () => shown.length);
  expect(shown).toEqual(["Could not play the next episode: HTTP error 403"]);
  await playing(players, "Episode 1");
  const back = await position();
  expect(back).toBeGreaterThan(11);
  expect(back).toBeLessThan(20);
  await until("one player", () => mpvRunning(server.directory).length === 1);

  // The list goes on from there.
  server.refused.clear();
  await press(">");
  await playing(players, "Episode 2");
});

test("an episode that does not get the screen brings back the one before", async () => {
  await cast(0, 12);
  players.add({ ...requestOf(2), url: unshown.url });
  await playing(players, "Episode 1");
  const shown = noteMessages();
  await press(">");
  await until("a message", () => shown.length);
  expect(shown).toEqual(["Could not play the next episode: the screen could not be opened"]);
  await playing(players, "Episode 1");
  expect(await position()).toBeGreaterThan(11);
});

test("an episode refused when the one before has ended closes the screen", async () => {
  await cast(1);
  await playing(players, "Episode 1");
  server.refused.add(episodes[1]!.path);
  await players.seek(28);
  await nothingLeft();
});

test("an episode whose stream breaks off stays on the screen and says so, and the moves still work", async () => {
  const { path, size } = episodes[1]!;
  server.expiresAt.set(path, size / 3);
  await cast(2);
  await playing(players, "Episode 1");
  const shown = noteMessages();
  await press(">");
  await playing(players, "Episode 2");
  await players.seek(6);
  await until("a message", () => shown.length, 15);
  expect(shown).toEqual(["The video stopped before its end (HTTP error 403): cast it again"]);
  await Bun.sleep(500);
  expect(await players.status()).toMatchObject({ state: "paused", title: "Episode 2" });
  // What was fetched can still be watched.
  await players.seek(-5);
  await playing(players, "Episode 2");
  await until("the second message", () => shown.length === 2, 15);

  await press("<");
  await playing(players, "Episode 1");
  await press(">");
  await until("the message of the episode returned to", () => shown.length === 3, 15);
  await press(">");
  await playing(players, "Episode 3");
  await press("<");
  await until("the message again", () => shown.length === 4, 15);
  await players.stop();
  await nothingLeft();
});

test("a film whose stream breaks off stays on the screen, and another cast plays over it", async () => {
  server.expiresAt.set(episodes[0]!.path, episodes[0]!.size / 3);
  await cast(0);
  const shown = noteMessages();
  await players.seek(7);
  await until("a message", () => shown.length, 15);
  expect((await players.status()).title).toBe("Episode 1");
  expect(await players.play(requestOf(2))).toEqual({ ok: true });
  await playing(players, "Episode 2");
});

test("a move asked for is answered once it is done, or with why it was not", async () => {
  startPlayers();
  expect(await players.move("next")).toEqual({ ok: false, error: "Nothing is playing" });
  await cast(2);
  await playing(players, "Episode 1");
  // Taken one after the other.
  const answers = await Promise.all((["next", "next", "next", "previous"] as const).map((asked) => players.move(asked)));
  expect(answers).toEqual([{ ok: true }, { ok: true }, { ok: false, error: "There is no next episode" }, { ok: true }]);
  expect(await players.status()).toMatchObject({ title: "Episode 2", place: 2, episodes: 3 });

  // The player kept is the one of the episode after: this one has to be fetched.
  server.refused.add(episodes[0]!.path);
  const error = "Could not play the previous episode: HTTP error 403";
  expect(await Promise.all([players.move("previous"), players.move("next")])).toEqual([{ ok: false, error }, { ok: false, error }]);
  await playing(players, "Episode 2");
  expect(await players.status()).toMatchObject({ place: 2 });
});

test("a move under way when everything is stopped, or replaced, is answered too", async () => {
  const stopped = { ok: false, error: "Stopped, or replaced by another cast" };
  await cast(2);
  const moves = [players.move("next"), players.move("next")];
  await players.stop();
  expect(await Promise.all(moves)).toEqual([stopped, stopped]);

  await cast(1);
  const move = players.move("next");
  await players.play(requestOf(3));
  expect(await move).toEqual(stopped);
});
