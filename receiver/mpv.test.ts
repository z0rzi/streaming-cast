import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askMpv, mpvRunning, NO_OUTPUT, until } from "./episodes.fixture.ts";
import { Mpv } from "./mpv.ts";

setDefaultTimeout(20_000);

const directory = mkdtempSync(join(tmpdir(), "streaming-cast-test-"));
const socketPath = join(directory, "mpv.sock");
const ARGS = ["--idle=yes", ...NO_OUTPUT];
const running = () => mpvRunning(directory);

let mpv: Mpv;
/** What was told, in order. */
let told: string[];
beforeEach(() => {
  mpv = new Mpv(socketPath);
  told = [];
  mpv.onEvent = ({ event, reason, args }) => told.push([event, reason, ...(args ?? [])].filter(Boolean).join(" "));
  mpv.onClosed = () => told.push("closed");
});
afterEach(async () => {
  for (const pid of running()) process.kill(pid, "SIGKILL");
  await mpv.close();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("the commands an mpv leaves without an answer fail when it dies, and its end is told once", async () => {
  await mpv.start(ARGS);
  const [pid] = running();
  process.kill(pid!, "SIGSTOP");
  const answers = Promise.allSettled([mpv.command("get_property", "pid"), mpv.commandsAtOnce("set outputs", ["no-osd set ao null"])]);
  process.kill(pid!, "SIGKILL");
  expect((await answers).map((a) => a.status === "rejected" && a.reason.message)).toEqual([
    "mpv get_property pid: mpv was closed",
    "mpv set outputs: mpv was closed",
  ]);
  await expect(mpv.command("get_property", "pid")).rejects.toThrow("mpv is not running");
  expect(await mpv.closedByOwner()).toBe(false);
  await mpv.close();
  expect(told.filter((what) => what === "closed")).toHaveLength(1);
  expect(mpv.running).toBe(false);
});

test("an mpv closed before it takes commands does not start, and leaves no process", async () => {
  const started = mpv.start(ARGS).then(() => "started", () => "failed");
  await mpv.close();
  expect(await started).toBe("failed");
  expect(running()).toEqual([]);
  expect(mpv.over).toBe(true);
  expect(told).toEqual([]);
});

test("each event of a video is told once and in order, up to its owner quitting", async () => {
  await mpv.start(ARGS);
  await mpv.command("loadfile", "av://lavfi:testsrc2");
  await until("the video to play", () => told.includes("playback-restart"));
  await mpv.commandsAtOnce("two messages", ["script-message first", "script-message second"]);
  await askMpv(socketPath, "quit").catch(() => {});
  await until("its end", () => told.includes("closed"));
  const compared = /^(start-file|file-loaded|playback-restart|client-message|end-file|closed)/;
  expect(told.filter((what) => compared.test(what))).toEqual([
    "start-file",
    "file-loaded",
    "playback-restart",
    "client-message first",
    "client-message second",
    "end-file quit",
    "closed",
  ]);
  expect(await mpv.closedByOwner()).toBe(true);
});
