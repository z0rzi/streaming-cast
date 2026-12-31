import { expect, test } from "bun:test";
import { displayFor, nextVideoTrack, type VideoTrack } from "./player.ts";

const v = (id: number, selected: boolean, height?: number): VideoTrack => ({ id, type: "video", selected, "demux-h": height });

test("the quality key goes round the video tracks, and never to none", () => {
  const audio = { id: 1, type: "audio", selected: true };
  expect(nextVideoTrack([v(1, true, 1080), audio, v(2, false, 720)])).toMatchObject({ track: { id: 2 }, label: "720p (2 of 2)" });
  expect(nextVideoTrack([v(1, false, 1080), v(2, true, 720)])?.track.id).toBe(1);
  // Video was switched off: back to the first track.
  expect(nextVideoTrack([v(1, false), v(2, false)])).toMatchObject({ track: { id: 1 }, label: "track 1 (1 of 2)" });
});

test("a stream with one quality has nothing to switch to", () => {
  expect(nextVideoTrack([v(1, true, 1080), { id: 1, type: "sub", selected: false }])).toBeNull();
});

test("finds the desktop's display when the shell does not name it", () => {
  const files = (() => ["bus", "wayland-1.lock", "wayland-1"]) as never;
  expect(displayFor({ XDG_RUNTIME_DIR: "/run" }, files)).toEqual({ WAYLAND_DISPLAY: "wayland-1" });
  expect(displayFor({ XDG_RUNTIME_DIR: "/run", DISPLAY: ":0" }, files)).toEqual({});
  expect(displayFor({ XDG_RUNTIME_DIR: "/run" }, (() => []) as never)).toEqual({});
});
