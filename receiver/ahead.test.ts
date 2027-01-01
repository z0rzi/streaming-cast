import { expect, test } from "bun:test";
import { episodesToPrepare, whatToLoad } from "./ahead.ts";

const marks = { from: 300, under: 120 };
/** An episode of 1000 seconds, with `ahead` of them fetched. */
const episode = (ahead: number, more = {}) => ({ ahead, toEnd: false, full: false, length: 1000, ...more });
const unopened = null;
const load = (...hidden: Parameters<typeof whatToLoad>[0]["hidden"]) =>
  whatToLoad({ onScreen: episode(500), hidden, comfortable: true, marks }).load;

test("loading ahead starts at 300 seconds ahead, and then goes on down to 120", () => {
  const comfortable = (ahead: number, was: boolean) =>
    whatToLoad({ onScreen: episode(ahead), hidden: [unopened], comfortable: was, marks });
  expect(comfortable(299, false)).toEqual({ comfortable: false, load: null });
  expect(comfortable(300, false)).toEqual({ comfortable: true, load: { index: 0, until: null } });
  expect(comfortable(120, true).comfortable).toBe(true);
  expect(comfortable(119, true)).toEqual({ comfortable: false, load: null });
  expect(comfortable(200, false).comfortable).toBe(false);
});

test("an episode on screen fetched to its end is comfortable, however little is left", () => {
  const onScreen = episode(5, { toEnd: true });
  expect(whatToLoad({ onScreen, hidden: [unopened], comfortable: false, marks }).load).toEqual({ index: 0, until: null });
});

test("the nearest episode goes to a quarter, then each of the others, then each to a half, and no further", () => {
  expect(load(episode(249), unopened, unopened)).toEqual({ index: 0, until: 250 });
  expect(load(episode(250), unopened, unopened)).toEqual({ index: 1, until: null });
  expect(load(episode(250), episode(100), unopened)).toEqual({ index: 1, until: 250 });
  expect(load(episode(250), episode(250), episode(249))).toEqual({ index: 2, until: 250 });
  expect(load(episode(250), episode(250), episode(250))).toEqual({ index: 0, until: 500 });
  expect(load(episode(500), episode(499), episode(250))).toEqual({ index: 1, until: 500 });
  expect(load(episode(500), episode(500), episode(500))).toBeNull();
});

test("an episode that can load no further does not keep the others from loading", () => {
  // Its stream broke off; its player holds all it may; nothing says how long it is.
  for (const stuck of [{ toEnd: true }, { full: true }, { length: null }]) {
    expect(load(episode(100, stuck), episode(100))).toEqual({ index: 1, until: 250 });
  }
});

test("without hidden players, nothing loads", () => {
  // Those that exited are not among them.
  expect(load()).toBeNull();
});

test("the episodes after the one on screen get a hidden player, once each, up to the number asked", () => {
  const prepare = (place: number, count: number, prepared: number, ahead: number) =>
    episodesToPrepare({ place, count }, prepared, ahead);
  expect(prepare(0, 1, 0, 4)).toEqual([]);
  expect(prepare(0, 2, 0, 4)).toEqual([1]);
  expect(prepare(0, 4, 2, 4)).toEqual([2, 3]);
  expect(prepare(0, 5, 2, 2)).toEqual([2]);
  expect(prepare(0, 5, 3, 2)).toEqual([]);
  expect(prepare(1, 5, 3, 2)).toEqual([3]);
  // Back to an earlier episode: those after it had theirs.
  expect(prepare(0, 5, 5, 4)).toEqual([]);
  expect(prepare(0, 5, 0, 0)).toEqual([]);
  expect(prepare(3, 5, 0, 0)).toEqual([]);
});
