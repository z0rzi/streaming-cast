import { expect, test } from "bun:test";
import { parseManifest, pickBest, sameSource, type Probe } from "./probe.ts";

const p = (o: Partial<Probe>): Probe => ({
  url: "u", status: 200, kind: "media", drm: false, live: false, duration: 100, ...o,
});

test("HLS master exposes its first variant", () => {
  const m = parseManifest("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720/index.m3u8\n");
  expect(m).toMatchObject({ kind: "master", drm: false, firstVariant: "720/index.m3u8" });
});

test("HLS media playlist sums segments; plain AES-128 is not DRM", () => {
  const m = parseManifest('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:6.0,\na\n#EXTINF:4.5,\nb\n#EXT-X-ENDLIST');
  expect(m).toMatchObject({ kind: "media", drm: false, live: false, duration: 10.5 });
});

test("HLS without an end marker is live, and a DRM key format is flagged", () => {
  const m = parseManifest('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:6,\na');
  expect(m).toMatchObject({ live: true, drm: true });
});

test("DASH duration and protection", () => {
  const m = parseManifest('<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT1H2M3.5S"><ContentProtection schemeIdUri="x"/></MPD>');
  expect(m).toMatchObject({ kind: "dash", drm: true, live: false, duration: 3723.5 });
});

test("other content is not a manifest", () => expect(parseManifest("<html>")).toBeNull());

test("picks the film over the ad, and the master over its variant", () => {
  const ad = p({ url: "ad", kind: "master", duration: 30 });
  const variant = p({ url: "variant", duration: 5400 });
  const master = p({ url: "master", kind: "master", duration: 5401 });
  expect(pickBest([ad, variant, master])?.url).toBe("master");
});

test("skips blocked and DRM candidates", () => {
  expect(pickBest([p({ status: 403 }), p({ drm: true })])).toBeNull();
});

test("prefers the video on screen over a longer one left from before", () => {
  const previous = p({ url: "previous", duration: 3700 });
  const current = p({ url: "current", duration: 2500 });
  expect(pickBest([previous, current], { duration: 2501 })?.url).toBe("current");
  expect(pickBest([previous, current])?.url).toBe("previous");
});

test("same length: the most recent wins; a live stream still wins without a duration", () => {
  expect(pickBest([p({ url: "old" }), p({ url: "new" })], { duration: 100 })?.url).toBe("new");
  expect(pickBest([p({ url: "vod" }), p({ url: "live", live: true })])?.url).toBe("live");
});

test("DRM on screen: the clear ad is not played instead", () => {
  const film = p({ url: "film", drm: true, duration: 5400 });
  const ad = p({ url: "ad", duration: 30 });
  expect(pickBest([film, ad], { duration: 5400, encrypted: true })).toBeNull();
  expect(pickBest([ad], { encrypted: true })).toBeNull();
});

test("the current video is refused: the previous one is not played instead", () => {
  expect(pickBest([p({ duration: 3700 }), p({ status: 403, duration: null })], { duration: 2500 })).toBeNull();
});

test("a plain file is recognised by its address, or because the rest does not fit", () => {
  const film = p({ url: "film", kind: "file", duration: null });
  const fileAd = p({ url: "ad", kind: "file", duration: null });
  expect(pickBest([film, fileAd], { source: "film", duration: 5400 })?.url).toBe("film");
  expect(pickBest([film, p({ url: "ad", duration: 30 })], { duration: 5400 })?.url).toBe("film");
});

test("audio and subtitle playlists are not videos", () => {
  expect(parseManifest("#EXTM3U\n#EXTINF:6,\na.vtt\n#EXT-X-ENDLIST")?.kind).toBe("track");
  expect(pickBest([p({ url: "video" }), p({ url: "subs", kind: "track" })], { duration: 100 })?.url).toBe("video");
});

test("a player fed by a script does not show a plain file: the trailer is not played for the refused film", () => {
  const film = p({ url: "film.m3u8", status: 403, kind: "unknown", duration: null });
  const trailer = p({ url: "trailer.mp4", kind: "file", duration: null });
  expect(pickBest([film, trailer], { source: "blob:https://site/0893a58b", duration: 6335 })).toBeNull();
});

test("reads the audio languages of a manifest", () => {
  const media = (lang: string) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",LANGUAGE="${lang}",URI="${lang}.m3u8"\n`;
  const hls = `#EXTM3U\n${media("fr-FR")}${media("ja")}#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n`;
  expect(parseManifest(hls)?.audio).toEqual(["fr", "ja"]);
  const set = (lang: string, type: string) => `<AdaptationSet lang="${lang}" contentType="${type}">`;
  expect(parseManifest(`<MPD>${set("ru", "audio")}${set("und", "audio")}${set("en", "text")}</MPD>`)?.audio).toEqual(["ru"]);
  expect(parseManifest("#EXTM3U\n#EXTINF:5,\na.ts\n")?.audio).toBeUndefined();
});

test("tells another source by its format and its audio languages", () => {
  const cast = p({ kind: "master", audio: ["fr", "ja"] });
  expect(sameSource(cast, p({ kind: "master", audio: ["ja"] }))).toBe(true);
  expect(sameSource(cast, p({ kind: "media" }))).toBe(true);
  expect(sameSource(cast, p({ kind: "master", audio: ["ru"] }))).toBe(false);
  expect(sameSource(cast, p({ kind: "dash" }))).toBe(false);
});
