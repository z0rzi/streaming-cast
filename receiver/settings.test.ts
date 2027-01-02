import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { numberSettings } from "./settings.ts";

test("a mistyped number stops the receiver, which names the setting and its value", async () => {
  const home = mkdtempSync(join(tmpdir(), "streaming-cast-settings-"));
  const receiver = Bun.spawn(["bun", join(import.meta.dir, "server.ts")], {
    env: { PATH: process.env.PATH, TMPDIR: home, CAST_PORT: "0", CAST_CONFIG_DIR: home, CAST_CAPTURE_DIR: home, CAST_BUFFER_GB: "3GB" },
    stdout: "ignore",
    stderr: "pipe",
  });
  // A receiver that starts all the same would run for ever.
  const giveUp = setTimeout(() => receiver.kill("SIGKILL"), 4000);
  try {
    const said = await new Response(receiver.stderr).text();
    expect(await receiver.exited).toBe(1);
    expect(said).toContain('CAST_BUFFER_GB is "3GB"');
  } finally {
    clearTimeout(giveUp);
    rmSync(home, { recursive: true, force: true });
  }
});

test("a setting missing or empty takes its default", () => {
  const defaults = { port: 8765, episodesAhead: 4, bufferBytes: 3_221_225_472, loadSpeed: 2, comfortable: { from: 300, under: 120 } };
  expect(numberSettings({})).toEqual(defaults);
  expect(
    numberSettings({
      CAST_PORT: "",
      CAST_LOAD_AHEAD: "",
      CAST_BUFFER_GB: "",
      CAST_LOAD_SPEED: " ",
      CAST_COMFORTABLE_FROM: "",
      CAST_COMFORTABLE_UNDER: "",
    }),
  ).toEqual(defaults);
});

test("a number is taken as it is, zero included", () => {
  expect(
    numberSettings({
      CAST_PORT: "0",
      CAST_LOAD_AHEAD: "0",
      CAST_BUFFER_GB: "0.5",
      CAST_LOAD_SPEED: "0",
      CAST_COMFORTABLE_FROM: "60",
      CAST_COMFORTABLE_UNDER: "60",
    }),
  ).toEqual({ port: 0, episodesAhead: 0, bufferBytes: 536_870_912, loadSpeed: 0, comfortable: { from: 60, under: 60 } });
});

test("a buffer of any size is a whole number of bytes, the only ones mpv reads", () => {
  expect(numberSettings({ CAST_BUFFER_GB: "3.3" }).bufferBytes).toBe(3_543_348_019);
});

for (const name of ["CAST_PORT", "CAST_LOAD_AHEAD", "CAST_BUFFER_GB", "CAST_LOAD_SPEED", "CAST_COMFORTABLE_FROM", "CAST_COMFORTABLE_UNDER"]) {
  test(`${name} is refused when it is negative or no number`, () => {
    expect(() => numberSettings({ [name]: "-1" })).toThrow(`${name} is "-1"`);
    expect(() => numberSettings({ [name]: "four" })).toThrow(`${name} is "four"`);
  });
}

test("a buffer that holds nothing is refused: no video plays with it", () => {
  expect(() => numberSettings({ CAST_BUFFER_GB: "0" })).toThrow('CAST_BUFFER_GB is "0"');
});

test("a buffer without limit is refused: mpv takes no such size", () => {
  expect(() => numberSettings({ CAST_BUFFER_GB: "Infinity" })).toThrow('CAST_BUFFER_GB is "Infinity"');
});

test("an episode cannot stop being comfortable above the mark where it becomes so", () => {
  expect(() => numberSettings({ CAST_COMFORTABLE_FROM: "100", CAST_COMFORTABLE_UNDER: "200" })).toThrow(
    "CAST_COMFORTABLE_UNDER (200, by default 120) is above CAST_COMFORTABLE_FROM (100, by default 300)",
  );
  // One of the two alone is held against the default of the other.
  expect(() => numberSettings({ CAST_COMFORTABLE_FROM: "100" })).toThrow("CAST_COMFORTABLE_UNDER (120, by default 120)");
});
