import { expect, test } from "bun:test";
import { subtitleLanguage } from "./languages.ts";
import { isDialogue } from "./subtitles.ts";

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
