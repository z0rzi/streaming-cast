import { expect, test } from "bun:test";
import { SlowAnswers } from "./answers.ts";

const start = () => new SlowAnswers({ answerWithin: 50, keptFor: 200 });
const idOf = (answered: unknown) => (answered as { pending: string }).pending;

test("a quick answer comes at once, and so does a quick failure", async () => {
  const answers = start();
  expect(await answers.of(Promise.resolve("played"))).toBe("played");
  await expect(answers.of(Promise.reject(new Error("no mpv")))).rejects.toThrow("no mpv");
});

test("a slow answer is fetched in several calls, once", async () => {
  const answers = start();
  const work = Promise.withResolvers<string>();
  const id = idOf(await answers.of(work.promise));
  expect(id).toBeString();
  expect(await answers.fetch(id)).toEqual({ pending: id });
  const last = answers.fetch(id);
  work.resolve("played");
  expect(await last).toBe("played");
  expect(answers.fetch(id)).toBeUndefined();
});

test("work that fails after the first call is told at the next one, once", async () => {
  const answers = start();
  const work = Promise.withResolvers<string>();
  const id = idOf(await answers.of(work.promise));
  work.reject(new Error("mpv was closed"));
  await Bun.sleep(20);
  expect(await answers.fetch(id)!.catch((e) => e.message)).toBe("mpv was closed");
  expect(answers.fetch(id)).toBeUndefined();
});

for (const outcome of ["resolve", "reject"] as const) {
  test(`an answer never fetched is forgotten, but only some time after it is ready (${outcome})`, async () => {
    const answers = start();
    const work = Promise.withResolvers<unknown>();
    const id = idOf(await answers.of(work.promise));
    // However long the work is, it is waited for.
    await Bun.sleep(300);
    expect(await answers.fetch(id)).toEqual({ pending: id });
    work[outcome](new Error("the answer"));
    await Bun.sleep(400);
    expect(answers.fetch(id)).toBeUndefined();
  });
}
