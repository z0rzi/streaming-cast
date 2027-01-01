import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { askMpv, EpisodeServer, until } from "./episodes.fixture.ts";
import { Player } from "./player.ts";

setDefaultTimeout(40_000);

const server = new EpisodeServer();
/** 200 seconds, in segments of 4 to 10 seconds. */
const episode = server.add("episode.m3u8", 200);
const long = server.add("long.m3u8", 900);
const socket = join(server.directory, "player.sock");
let player: Player;

function start({ url = episode.url, ...options }: { hidden?: boolean; loadSpeed?: number; url?: string } = {}) {
  player = new Player(socket, {
    ytdlSubtitles: "en",
    extraArgs: ["--no-config", "--really-quiet", "--vo=null", "--ao=null"],
    bufferBytes: 1024 ** 3,
    bufferDirectory: server.directory,
    ...options,
  });
  return player.play({ url, resolvePage: false, segmented: true });
}
const segments = () => server.requests.filter((r) => r.path.endsWith(".ts"));
const ahead = async () => (await player.buffered()).ahead;

afterEach(async () => {
  await player.close();
  server.tooMany = null;
  server.forget();
});
afterAll(() => server.close());

test("a site that refuses for a while is waited for, and no part of the video is skipped", async () => {
  server.tooMany = { after: 5, seconds: 3 };
  expect(await start({ hidden: true })).toEqual({ ok: true });
  await until("all of it", async () => (await player.buffered()).toEnd, 20);
  expect(await ahead()).toBeGreaterThan(195);
  // Each once, but for those refused.
  expect(segments().length).toBeLessThanOrEqual(new Set(segments().map((r) => r.path)).size + 3);
});

test("an episode refused for long is given up at once, saying for how long", async () => {
  server.tooMany = { after: 0, seconds: 3471 };
  const asked = Date.now();
  expect(await start()).toEqual({ ok: false, error: "the site got too many requests, and refuses more for 58 min" });
  expect(Date.now() - asked).toBeLessThan(10_000);
  expect(segments().length).toBeLessThan(4);
});

for (const hidden of [true, false]) {
  test(`a ${hidden ? "hidden" : "shown, paused"} player loads no faster than its pace, and does not stop`, async () => {
    expect(await start({ hidden, loadSpeed: 4 })).toEqual({ ok: true });
    if (!hidden) await player.togglePause();
    await until("the start, at full speed", async () => (await ahead()) >= 58, 5);
    const from = Date.now();
    const pace = () => 60 + (4 * (Date.now() - from)) / 1000;
    while (Date.now() - from < 14_000) {
      // A step, and a segment.
      expect(await ahead()).toBeLessThan(pace() + 32);
      await Bun.sleep(200);
    }
    expect(await ahead()).toBeGreaterThan(pace() - 25);
  });
}

test("after a jump past what is loaded, the pace starts again", async () => {
  expect(await start({ loadSpeed: 30, url: long.url })).toEqual({ ok: true });
  await until("much more than the start", async () => (await ahead()) > 340, 15);
  await askMpv(socket, "seek", 450, "absolute+exact");
  await until("the jump", async () => (await ahead()) < 300, 5);
  await Bun.sleep(1000);
  // 60 seconds at full speed, a step of 150, and a segment: not the 360 allowed before.
  expect(await ahead()).toBeLessThan(330);
});
