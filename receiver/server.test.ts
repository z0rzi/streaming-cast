import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askMpv, dialogue, EpisodeServer, mpvRunning, until } from "./episodes.fixture.ts";
import { isScrambled, scramble, unscramble } from "./scrambled.ts";

setDefaultTimeout(60_000);

const site = new EpisodeServer();
const streams = [1, 2, 3].map((n) => site.add(`s01e0${n}.mkv`, 30));
const ad = site.add("ad.mkv", 5);
const home = mkdtempSync(join(tmpdir(), "streaming-cast-server-"));
const sockets = join(home, "sockets");
mkdirSync(sockets);
const python = join(home, "python");

const receiver = Bun.spawn(["bun", join(import.meta.dir, "server.ts")], {
  env: {
    PATH: process.env.PATH,
    CAST_PORT: "0",
    CAST_CONFIG_DIR: home,
    CAST_CAPTURE_DIR: home,
    CAST_BUFFER_DIR: home,
    // Nothing is searched online: a test can put a script of its own here.
    CAST_PYTHON: python,
    // mpv also writes the text it has on the picture, before the position of each frame.
    CAST_MPV_ARGS:
      "--no-config --really-quiet --vo=null --ao=null --msg-level=statusline=status --term-osd=force --term-status-msg=at:${=time-pos}",
    XDG_RUNTIME_DIR: sockets,
  },
  stdout: "pipe",
  stderr: "pipe",
});
let address = "";
let output = "";
/** The errors logged, still shown among the test's own. */
let errors = "";
const reading = Promise.all([
  (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of receiver.stdout) output += decoder.decode(chunk, { stream: true });
  })(),
  (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of receiver.stderr) {
      process.stderr.write(chunk);
      errors += decoder.decode(chunk, { stream: true });
    }
  })(),
]);
beforeAll(async () => {
  await until("the receiver", () => (address = output.match(/Receiver on (\S+)\n/)?.[1] ?? ""));
});
afterAll(async () => {
  receiver.kill();
  await receiver.exited;
  await reading;
  await until("no mpv", () => !mpvRunning(home).length);
  rmSync(home, { recursive: true, force: true });
  site.close();
});

const post = async (path: string, body: object = {}) => {
  const authorization = `Bearer ${readFileSync(join(home, "token"), "utf8").trim()}`;
  return (await fetch(new URL(path, address), { method: "POST", headers: { authorization }, body: JSON.stringify(body) })).json() as any;
};
const pageOf = (n: number) => `https://series.example/tv/456/1/${n}`;
const seen = (n: number, { url } = streams[n - 1]!) => ({
  pageUrl: pageOf(n),
  title: `Watch Metropolis S01E0${n} Online | Example`,
  duration: 30,
  candidates: [{ url, headers: {} }],
});
const playing = (n: number) =>
  until(`episode ${n} to play`, async () => {
    const { state, title, position } = await post("/status");
    return state === "playing" && title === `Metropolis S01E0${n}` && position > 0.2;
  });
/** The frames that had `text` on the picture, by their position in seconds. */
const framesWith = (text: string) =>
  [...output.matchAll(/([^]*?)^at:([\d.]+)$/gm)].filter(([, shown]) => shown!.includes(text)).map(([, , at]) => Number(at));
/** Presses a key in the player on screen, the one that plays. */
const press = (key: string) => ask("keypress", key);
const ask = async (...command: unknown[]): Promise<any> => {
  for (const name of readdirSync(sockets).filter((n) => n.endsWith(".sock"))) {
    const socket = join(sockets, name);
    // A hidden one may be starting, not paused yet, or closing.
    const moving = await Promise.all(["pause", "time-pos"].map((p) => askMpv(socket, "get_property", p).catch(() => null)));
    if (moving[0] === false && moving[1] !== null) return askMpv(socket, ...command);
  }
  throw new Error("No player on screen");
};

test("the episodes sent after a cast are played in order, and the controls follow", async () => {
  const { ok, queue } = await post("/cast", seen(1));
  expect(ok).toBe(true);
  expect(queue).toMatchObject({ minimum: 15, next: [pageOf(2), "https://series.example/tv/456/2/1"] });
  const send = (n: number, more = {}) => post("/queue", { queue: queue.id, wanted: pageOf(n), ...seen(n), ...more });

  expect(await send(2, { queue: "another" })).toEqual({ ok: false, error: "Another video was cast since", next: [] });
  expect(await send(2, seen(3))).toEqual({ ok: false, error: "The site opened another episode" });
  expect(await send(2, { ...seen(2, ad), duration: 5 })).toEqual({
    ok: false,
    error: "Only a short video, probably an ad",
    next: [],
  });
  expect(await send(2, seen(2, streams[0]))).toEqual({ ok: false, error: "Same stream as another episode" });
  expect((await send(2, { candidates: [] })).error).toBe("No stream to play");

  for (const n of [2, 3]) expect(await send(n)).toMatchObject({ ok: true, url: streams[n - 1]!.url });
  for (const n of [1, 2]) {
    await playing(n);
    expect((await post("/status")).guess).toBe(`Metropolis S01E0${n}`);
    await press(">");
  }
  await playing(3);

  expect((await post("/status")).guess).toBe("Metropolis S01E03");
  // Nothing to fetch in this test: the search is made, and for the episode on screen.
  expect(await post("/subtitles")).toEqual({ ok: false, error: "Online search is not installed: run `bun run setup`" });
  await post("/seek", { seconds: 15 });
  await until("the seek", async () => (await post("/status")).position > 15);
  await post("/pause");
  expect((await post("/status")).state).toBe("paused");

  await post("/stop");
  await until("no mpv", () => !mpvRunning(home).length);
  expect((await post("/status")).state).toBe("idle");
  expect((await send(2)).error).toBe("Another video was cast since");
});

test("a source other than the one cast is refused, and so is an episode once mpv was closed", async () => {
  const { queue } = await post("/cast", seen(1));
  const hls = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("#EXTM3U\n#EXTINF:30,\na.ts\n#EXT-X-ENDLIST\n"),
  });
  const wanted = { queue: queue.id, wanted: pageOf(2) };
  const other = await post("/queue", { ...wanted, ...seen(2), candidates: [{ url: `${hls.url}a.m3u8`, headers: {} }] });
  hls.stop(true);
  expect(other).toEqual({ ok: false, error: "Another source than the one cast: format or audio language differs", next: [] });

  await press("q").catch(() => {});
  await until("no mpv", () => !mpvRunning(home).length);
  expect(await post("/queue", { ...wanted, ...seen(2) })).toEqual({ ok: false, error: "The player was stopped", next: [] });
});

/** The title of the subtitles showing, and how many are loaded. */
const subtitles = async () => {
  const tracks = ((await ask("get_property", "track-list")) as any[]).filter((t) => t.type === "sub");
  return [tracks.find((t) => t.selected)?.title, tracks.length];
};

test("fetched subtitles are looked for again at each episode, and never offered twice after a return", async () => {
  // Stands for the online search: finds one file for each episode, and nothing else.
  const searches = join(home, "searches");
  const online = join(home, "online.srt");
  writeFileSync(online, dialogue("Who are you?"));
  writeFileSync(
    python,
    `#!/bin/sh
    read request
    echo "$request" >> ${searches}
    case "$request" in
      *'"skip":[]'*) echo '{"ok":true,"path":"${online}","id":"found","provider":"online","rejected":[]}' ;;
      *) echo '{"ok":false,"error":"no match","rejected":[]}' ;;
    esac`,
    { mode: 0o755 },
  );
  for (const n of [1, 2]) writeFileSync(join(site.directory, `${n}.srt`), dialogue(`What is that, in ${n}?`));
  const fileOf = (n: number) => [{ url: new URL(`/${n}.srt`, streams[0]!.url).href, headers: {} }];
  const { queue } = await post("/cast", { ...seen(1), subtitles: fileOf(1) });
  await post("/queue", { queue: queue.id, wanted: pageOf(2), ...seen(2), subtitles: fileOf(2) });
  await post("/queue", { queue: queue.id, wanted: pageOf(3), ...seen(3) });
  const asked = () => readFileSync(searches, "utf8").trim().split("\n").map((line) => JSON.parse(line).episode);

  await playing(1);
  expect(await post("/subtitles")).toEqual({ ok: true, source: "from the page" });
  output = "";
  await press(">");
  await playing(2);
  await until("the subtitles of its page", async () => (await subtitles())[0] === "from the page");
  // The search has its own message, and the name its 4 seconds all the same.
  await until("the name to go", async () => (await post("/status")).position > 5);
  const named = framesWith("Metropolis S01E02 (2 of 3)\n");
  expect(named.at(-1)! - named[0]!).toBeWithin(3, 4.3);
  expect(framesWith("Subtitles: from the page\n").length).toBeGreaterThan(50);
  await press("<");
  await playing(1);
  await Bun.sleep(300);
  expect(await subtitles()).toEqual(["from the page", 1]);
  expect(await post("/subtitles")).toEqual({ ok: true, source: "Metropolis S01E01 (online)" });
  expect(asked()).toEqual([1]);

  for (const n of [2, 3]) {
    await press(">");
    await playing(n);
  }
  await until("the subtitles found online", async () => (await subtitles())[0] === "online");
  expect(asked()).toEqual([1, 3]);
  await press("<");
  await playing(2);
  await press(">");
  await playing(3);
  expect(await subtitles()).toEqual(["online", 1]);
  expect((await post("/subtitles")).error).toContain("No other subtitles");
  // Then it starts over, with the file it has.
  await post("/subtitles");
  expect(await subtitles()).toEqual(["online", 1]);
  await post("/stop");
});

/**
 * Searches for subtitles of an episode with `script` as the online search. Resolves once the error answered is on the
 * picture and in the log, with the error and all that was written there.
 */
async function brokenSearch(script: string, beforeStop?: () => Promise<void>) {
  writeFileSync(python, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  await post("/cast", seen(1));
  await playing(1);
  output = errors = "";
  const { ok, error } = await post("/subtitles");
  expect(ok).toBe(false);
  await until("the error on the picture", () => framesWith(error).length);
  // Frames written from now on.
  const before = output;
  output = "";
  await until("more frames", () => framesWith("").length > 10);
  expect(framesWith("Looking for subtitles")).toEqual([]);
  await until("the error in the log", () => errors.includes(error.replace("The subtitle search failed: ", "")));
  await beforeStop?.();
  await post("/stop");
  return { error: error as string, written: before + output + errors };
}

test("a mistake in the account file is told by the file's name, and nothing of what it holds", async () => {
  const account = join(home, "opensubtitles.json");
  try {
    for (const mistake of ['{ "username": "madeupname", "password": madeupsecret }', '"madeupsecret"', '{ "user": "madeupname", "password": "madeupsecret" }']) {
      writeFileSync(account, mistake);
      const { error, written } = await brokenSearch("echo '{}'");
      expect(error).toContain("opensubtitles.json");
      expect(error + written).not.toMatch(/madeup/);
    }
  } finally {
    rmSync(account, { force: true });
  }
});

test("an online search that answers anything but its JSON result says so, without what it printed", async () => {
  for (const printed of ["Traceback: no module named subliminal", "{}", ""]) {
    const { error, written } = await brokenSearch(`cat > /dev/null; echo '${printed}'`);
    expect(error).toBe("The subtitle search failed: the online search gave no result that can be read");
    expect(written).not.toContain("Traceback");
  }
});

test("subtitles mpv refuses are told, and the next search goes past them", async () => {
  const searches = join(home, "refused-searches");
  const refused = join(home, "refused.srt");
  writeFileSync(refused, "No dialogue here");
  const { error } = await brokenSearch(
    `cat >> ${searches}; echo >> ${searches}; echo '{"ok":true,"path":"${refused}","id":"refused","provider":"online","rejected":[]}'`,
    async () => void (await post("/subtitles")),
  );
  expect(error).toContain("mpv");
  const skipped = readFileSync(searches, "utf8").trim().split("\n").map((line) => JSON.parse(line).skip);
  expect(skipped).toEqual([[], ["refused"]]);
});

test("the picture shows the episode's name and place for 4 seconds at each start, and the routes move in the list", async () => {
  expect(await post("/next")).toEqual({ ok: false, error: "Nothing is playing" });
  output = "";
  const { queue } = await post("/cast", seen(1));
  await playing(1);
  // No other episode is known yet.
  const alone = await post("/status");
  expect(alone.title).toBe("Metropolis S01E01");
  expect(alone).not.toHaveProperty("place");
  await until("the name to go", async () => (await post("/status")).position > 5);
  const first = framesWith("Metropolis S01E01\n");
  expect(first[0]).toBeLessThan(1);
  expect(first.at(-1)! - first[0]!).toBeWithin(3, 4.3);
  expect(framesWith("(1 of")).toEqual([]);

  for (const n of [2, 3]) await post("/queue", { queue: queue.id, wanted: pageOf(n), ...seen(n) });
  expect(await post("/status")).toMatchObject({ place: 1, episodes: 3 });
  expect(await post("/next")).toEqual({ ok: true });
  // The answer comes once the swap is done.
  expect(await post("/status")).toMatchObject({ title: "Metropolis S01E02", place: 2, episodes: 3 });
  await until("the name to go", async () => (await post("/status")).position > 5);
  const second = framesWith("Metropolis S01E02 (2 of 3)\n");
  expect(second[0]).toBeLessThan(1);
  expect(second.at(-1)! - second[0]!).toBeWithin(3, 4.3);

  expect(await post("/next")).toEqual({ ok: true });
  expect(await post("/next")).toEqual({ ok: false, error: "There is no next episode" });
  expect(await post("/status")).toMatchObject({ title: "Metropolis S01E03", place: 3 });
  for (const n of [2, 1]) {
    expect(await post("/previous")).toEqual({ ok: true });
    expect(await post("/status")).toMatchObject({ title: `Metropolis S01E0${n}`, place: n });
  }
  expect(await post("/previous")).toEqual({ ok: false, error: "There is no previous episode" });
  await until("the name of an episode returned to", () => framesWith("Metropolis S01E01 (1 of 3)\n").length);
  await post("/stop");
  expect(await post("/status")).not.toHaveProperty("place");
  expect(await post("/previous")).toEqual({ ok: false, error: "Nothing is playing" });
});

test("a video with no name of its own has the tab's title", async () => {
  // The page says no more than the name of its site.
  await post("/cast", { ...seen(1), title: "Series" });
  await until("it to play", async () => (await post("/status")).state === "playing");
  expect((await post("/status")).title).toBe("Series");
  await post("/stop");
});

test("a protected video is refused as such, whether its stream or the page's player says so", async () => {
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key"\n#EXTINF:30,\na.ts\n#EXT-X-ENDLIST\n'),
  });
  const refused = { ok: false, error: "This video is DRM-protected, so it cannot be cast" };
  try {
    const candidates = [{ url: `${host.url}a.m3u8`, headers: {} }];
    expect(await post("/cast", { ...seen(1), candidates })).toMatchObject(refused);
  } finally {
    host.stop(true);
  }
  // The clear stream beside it is the ad.
  expect(await post("/cast", { ...seen(1, ad), duration: 1400, encrypted: true })).toMatchObject(refused);
});

test("streams that only the browser may read are told as refused, each reason once", async () => {
  // The page is there too, as yt-dlp is given its address next.
  const statuses: Record<string, number> = { "/a.m3u8": 403, "/b.m3u8": 403, "/c.m3u8": 410 };
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => new Response(null, { status: statuses[new URL(req.url).pathname] ?? 404 }),
  });
  try {
    const candidates = ["a", "b", "c"].map((name) => ({ url: `${host.url}${name}.m3u8`, headers: {} }));
    const { ok, error } = await post("/cast", { ...seen(1), pageUrl: `${host.url}tv/456/1/1`, candidates });
    expect(ok).toBe(false);
    expect(error).toBe("Streams found, but refused outside the browser (403, 410)");
  } finally {
    host.stop(true);
  }
});

test("a page that opens another video than the one on screen is refused, and nothing is left playing", async () => {
  // Stands for a page yt-dlp reads: mpv opens the address it is given, a video of 30 seconds.
  const page = { ...seen(1), pageUrl: streams[0]!.url, candidates: [] };
  expect(await post("/cast", { ...page, duration: 1400 })).toMatchObject({
    ok: false,
    error: "Only another video of this page could be read",
  });
  expect((await post("/status")).state).toBe("idle");
  // The same page is fine when the lengths agree.
  expect(await post("/cast", page)).toMatchObject({ ok: true, via: "yt-dlp" });
  await post("/stop");
});

test("a host that wants scrambled addresses is never asked for a plain one", async () => {
  site.add("film.m3u8", 12);
  const plain: string[] = [];
  let segments = 0;
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (!isScrambled(req.url)) {
        plain.push(req.url);
        return new Response(null, { status: 410 });
      }
      const { pathname } = new URL(unscramble(req.url));
      if (pathname === "/master.m3u8") return new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=300000\nfilm.m3u8\n");
      if (pathname.endsWith(".ts")) segments++;
      return new Response(Bun.file(join(site.directory, pathname)));
    },
  });
  try {
    const url = scramble(`${host.url}master.m3u8`);
    const film = { pageUrl: "https://films.example/metropolis", title: "Metropolis", duration: 12, candidates: [{ url, headers: {} }] };
    expect(await post("/cast", film)).toMatchObject({ ok: true, via: "master", url });
    await until("the film to play", async () => {
      const { state, position } = await post("/status");
      return state === "playing" && position > 0.2;
    });
    expect(segments).toBeGreaterThan(0);
    expect(plain).toEqual([]);
  } finally {
    await post("/stop");
    host.stop(true);
  }
});

test("the scrambled playlists of a list are forgotten once another cast replaced it, and no sooner", async () => {
  for (const n of [1, 2, 3]) site.add(`list${n}.m3u8`, 12);
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => new Response(Bun.file(join(site.directory, new URL(unscramble(req.url)).pathname))),
  });
  const from = (name: string) => ({ duration: 12, candidates: [{ url: scramble(`${host.url}${name}.m3u8`), headers: {} }] });
  /** What each player has open, hidden ones included. */
  const opened = async () => {
    const names = readdirSync(sockets).filter((name) => name.endsWith(".sock"));
    const paths = await Promise.all(names.map((name) => askMpv(join(sockets, name), "get_property", "path").catch(() => null)));
    return paths.filter((path) => path !== null) as string[];
  };
  const statuses = (addresses: string[]) => Promise.all(addresses.map(async (url) => (await fetch(url)).status));
  try {
    const { queue } = await post("/cast", { ...seen(1), ...from("list1") });
    for (const n of [2, 3]) {
      expect(await post("/queue", { queue: queue.id, wanted: pageOf(n), ...seen(n), ...from(`list${n}`) })).toMatchObject({ ok: true });
    }
    expect(await post("/next")).toEqual({ ok: true });
    // The one kept, the one on screen, and a hidden one.
    await until("the three episodes to be open", async () => (await opened()).length === 3);
    const former = await opened();
    expect(new Set(former).size).toBe(3);
    expect(await statuses(former)).toEqual([200, 200, 200]);

    // Refused before it changes anything: the former list still plays.
    expect(await post("/cast", { ...seen(1), candidates: [], encrypted: true })).toMatchObject({ ok: false });
    expect(await statuses(former)).toEqual([200, 200, 200]);
    expect(await post("/previous")).toEqual({ ok: true });

    expect(await post("/cast", { ...seen(1), ...from("list1") })).toMatchObject({ ok: true });
    const current = await opened();
    expect(former).not.toContain(current[0]!);
    expect(await statuses(former)).toEqual([404, 404, 404]);
    expect(await statuses(current)).toEqual([200]);
  } finally {
    await post("/stop");
    host.stop(true);
  }
});
