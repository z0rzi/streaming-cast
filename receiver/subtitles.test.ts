import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { EpisodeServer } from "./episodes.fixture.ts";
import { subtitleLanguage } from "./languages.ts";
import { Players } from "./players.ts";
import { isDialogue, Subtitles } from "./subtitles.ts";

const vtt = (line: string, count = 100, step = 10) =>
  "WEBVTT\n\n" +
  Array.from({ length: count }, (_, i) => {
    const t = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
    return `${t(i * step)} --> ${t(i * step + 2)}\n${line}\n`;
  }).join("\n");

test("accepts dialogue in the language", () => {
  expect(isDialogue(vtt("What is that?"), subtitleLanguage("en"), 1000)).toBe(true);
  expect(isDialogue(vtt("Vous ne dites pas que..."), subtitleLanguage("fr"), 1000)).toBe(true);
});
test("rejects another language", () => expect(isDialogue(vtt("Vous ne dites rien"), subtitleLanguage("en"), 1000)).toBe(false));
test("rejects thumbnails", () => expect(isDialogue(vtt("the.jpg#xywh=0,0,1,1"), subtitleLanguage("en"), 1000)).toBe(false));
test("rejects chapters", () => expect(isDialogue(vtt("The end is that", 5), subtitleLanguage("en"), 50)).toBe(false));
test("rejects the previous video's file", () => {
  expect(isDialogue(vtt("What is that?"), subtitleLanguage("en"), 500)).toBe(false);
  expect(isDialogue(vtt("What is that?"), subtitleLanguage("en"), 5000)).toBe(false);
});

test("an unsupported language is refused", () => expect(() => subtitleLanguage("xx")).toThrow("not supported"));

describe("the video's own subtitles", () => {
  const server = new EpisodeServer();
  const { url } = server.add("film.mkv", 30, { subtitles: ["eng", "spa", "fre"] });
  const players = new Players(server.directory, {
    ytdlSubtitles: "fr",
    extraArgs: ["--no-config", "--really-quiet", "--vo=null", "--ao=null"],
    bufferBytes: 1024 ** 3,
    bufferDirectory: server.directory,
    episodesAhead: 0,
    comfortable: { from: 300, under: 120 },
  });
  afterAll(async () => {
    await players.stop();
    server.close();
  });

  test("are those in the language set, not the stream's default, and another press goes past them", async () => {
    const subtitles = new Subtitles(players, {
      language: subtitleLanguage("fr"),
      directory: server.directory,
      python: join(server.directory, "no-python"),
      accountFile: join(server.directory, "no-account"),
    });
    expect(await players.play({ url, resolvePage: false })).toEqual({ ok: true });
    await subtitles.reset({ page: { url: "https://films.example/metropolis", title: "Metropolis (1927)" }, files: [] });
    const showing = async () => (await players.subtitleTracks()).find((track) => track.selected)?.lang;
    expect(await showing()).toBe("eng");

    expect(await subtitles.next()).toEqual({ ok: true, source: "from the video" });
    expect(await showing()).toBe("fre");
    // No other in French: the search goes on online, which is not there.
    expect((await subtitles.next()).ok).toBe(false);
    expect(await showing()).toBe("fre");
  }, 20_000);
});
