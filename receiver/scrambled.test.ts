import { afterAll, expect, test } from "bun:test";
import { probe } from "./probe.ts";
import { addressListedIn, isScrambled, scramble, ScrambledPlaylists, streamKey, unscramble } from "./scrambled.ts";

const plain = "https://host.example/films/12/seg-1-v1.ts?t=1799698486&hi=0808";
// Made apart from this code, by the same steps as the host's player.
const scrambled =
  "https://host.example/x-en-x/khw5kvq2Ya9rHmxIqa8xRp9GSmqIRn12Rn50qG90jBE3FBw2FBQ0FhzrHiw9RhQcFD==";
const at = 499_676 * 3_600_000;

test("an address is scrambled as the host's player does, and back", () => {
  expect(scramble(plain, at)).toBe(scrambled);
  expect(unscramble(scrambled)).toBe(plain);
  expect(isScrambled(scrambled)).toBe(true);
  expect(isScrambled(plain)).toBe(false);
});

test("an address already scrambled, or of a file the player leaves alone, stays as it is", () => {
  expect(scramble(scrambled, at)).toBe(scrambled);
  expect(scramble("https://host.example/key.bin")).toBe("https://host.example/key.bin");
  expect(unscramble(plain)).toBe(plain);
});

const direct = (url: string) => ({ asked: url, answered: url });

test("the files of a playlist are scrambled only when the playlist is", () => {
  expect(addressListedIn(direct("https://site.example/a/master.m3u8"), "720/index.m3u8")).toBe("https://site.example/a/720/index.m3u8");
  const listed = addressListedIn(direct(scramble("https://host.example/a/master.m3u8")), "720/index.m3u8");
  expect(isScrambled(listed)).toBe(true);
  expect(unscramble(listed)).toBe("https://host.example/a/720/index.m3u8");
});

test("an address with the same mark but made in another way is left alone", () => {
  for (const url of ["https://host.example/x-en-x/%%%", "https://host.example/x-en-x/abcd"]) {
    expect(isScrambled(url)).toBe(false);
    expect(unscramble(url)).toBe(url);
    expect(scramble(url)).toBe(url);
  }
});

test("a stream is the same at another hour and with other access codes, and another file is not", () => {
  const key = streamKey(scramble("https://host.example/a/1.m3u8?t=1", at));
  expect(streamKey(scramble("https://host.example/a/1.m3u8?t=2", at + 3_600_000))).toBe(key);
  expect(streamKey(scramble("https://host.example/a/2.m3u8?t=1", at))).not.toBe(key);
  expect(streamKey("https://site.example/play?id=1")).toBe("https://site.example/play?id=1");
});

const asked: { path: string; referer: string | null }[] = [];
const host = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req): Response {
    const { pathname } = new URL(unscramble(req.url));
    asked.push({ path: new URL(req.url).pathname, referer: req.headers.get("referer") });
    if (pathname === "/a/master.m3u8")
      return new Response('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="sound.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720/index.m3u8\n');
    if (pathname === "/a/720/index.m3u8")
      return new Response('#EXTM3U\r\n#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"\r\n#EXTINF:4,\r\nseg-1.ts?t=1\r\n#EXT-X-ENDLIST\r\n');
    if (pathname === "/moved/master.m3u8") return Response.redirect("/cdn/master.m3u8");
    if (pathname === "/cdn/master.m3u8") return new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n");
    if (pathname === "/odd/master.m3u8")
      return new Response(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${scramble(`${host.url}a/720/index.m3u8`)}\n#EXT-X-STREAM-INF:BANDWIDTH=2\nvariant?id=2\n`);
    if (pathname === "/dash/film.mpd")
      return new Response(`<MPD><BaseURL>${host.url}cdn/</BaseURL><SegmentTemplate initialization="init.webm?t=1&amp;h=2" media="${host.url}v/$Number$.webm?t=1"/></MPD>`);
    if (pathname === "/busy/master.m3u8") return new Response(null, { status: 429, headers: { "retry-after": "3471" } });
    return new Response(null, { status: 410 });
  },
});
const playlists = new ScrambledPlaylists();
afterAll(() => {
  playlists.close();
  host.stop(true);
});

test("mpv gets playlists whose files have the addresses the host expects", async () => {
  const headers = { Referer: "https://site.example/" };
  const address = playlists.addressOf({ url: scramble(`${host.url}a/master.m3u8`), headers });
  const master = await (await fetch(address)).text();
  const [, sound] = master.match(/URI="([^"]+)"/)!;
  const video = master.trim().split("\n").at(-1)!;
  for (const url of [sound!, video]) expect(new URL(url).host).toBe(new URL(address).host);

  const lines = (await (await fetch(video)).text()).split("\n");
  expect(lines[1]).toBe(`#EXT-X-KEY:METHOD=AES-128,URI="${host.url}key.bin"`);
  expect(isScrambled(lines[3]!)).toBe(true);
  expect(unscramble(lines[3]!)).toBe(`${host.url}a/720/seg-1.ts?t=1`);

  // The host's refusal reaches mpv, which says it to the owner.
  expect((await fetch(sound!)).status).toBe(410);
  expect(asked.every(({ path, referer }) => path.startsWith("/x-en-x/") && referer === headers.Referer)).toBe(true);
  expect((await fetch(new URL("/other/index.m3u8?of=x", address))).status).toBe(404);
});

test("the wait a host asks for reaches mpv, and none is made up", async () => {
  const refusal = async (path: string) => {
    const { status, headers } = await fetch(playlists.addressOf({ url: scramble(`${host.url}${path}`), headers: {} }));
    return { status, wait: headers.get("retry-after") };
  };
  expect(await refusal("busy/master.m3u8")).toEqual({ status: 429, wait: "3471" });
  expect(await refusal("gone/master.m3u8")).toEqual({ status: 410, wait: null });
});

test("the playlists of a master go through the receiver, however their addresses are written", async () => {
  const address = playlists.addressOf({ url: scramble(`${host.url}odd/master.m3u8`), headers: {} });
  const variants = (await (await fetch(address)).text()).split("\n").filter((line) => line && !line.startsWith("#"));
  expect(variants.map((url) => new URL(url).host)).toEqual(Array(2).fill(new URL(address).host));
  const segment = (await (await fetch(variants[0]!)).text()).split("\n")[3]!;
  expect(unscramble(segment)).toBe(`${host.url}a/720/seg-1.ts?t=1`);
  expect(isScrambled(segment)).toBe(true);
});

test("after a redirect to a plain address, the probe and mpv still ask for scrambled ones", async () => {
  const url = scramble(`${host.url}moved/master.m3u8`);
  asked.length = 0;
  await probe({ url, headers: {} });
  const variant = asked.at(-1)!.path;
  expect(unscramble(new URL(variant, host.url).href)).toBe(`${host.url}cdn/v.m3u8`);
  expect(variant).toStartWith("/x-en-x/");
  const text = await (await fetch(playlists.addressOf({ url, headers: {} }))).text();
  expect(new URL(text.trim().split("\n").at(-1)!).searchParams.get("of")).toBe(`${host.url}cdn/v.m3u8`);
});

test("the files of a DASH playlist are asked for at scrambled addresses", async () => {
  const address = playlists.addressOf({ url: scramble(`${host.url}dash/film.mpd?t=1`), headers: {} }, "dash");
  const text = await (await fetch(address)).text();
  const [, base] = text.match(/<BaseURL>([^<]+)</)!;
  const [, media] = text.match(/media="([^"]+)"/)!;
  expect(text).toContain('initialization="init.webm?t=1&amp;h=2"');

  const target = async (url: string) => (await fetch(url, { redirect: "manual" })).headers.get("location")!;
  for (const [asked, path] of [
    [new URL("init.webm?t=1&h=2", base).href, "cdn/init.webm?t=1&h=2"],
    [media!.replace("$Number$", "7"), "v/7.webm?t=1"],
    [new URL("1.webm?t=1", address).href, "dash/1.webm?t=1"],
  ] as const) {
    const location = await target(asked);
    expect(isScrambled(location)).toBe(true);
    expect(unscramble(location)).toBe(`${host.url}${path}`);
  }

  playlists.forgetAllBut([]);
  expect((await fetch(new URL("1.webm", address), { redirect: "manual" })).status).toBe(404);
});
