import { expect, test } from "bun:test";
import { move, type Moves } from "./moves.ts";

const at = (place: number, count: number, kept: number | null = null): Moves => ({ place, count, kept, swap: null, waiting: [] });

test("next, and the end of an episode, swap to the episode after, and keep the one they leave", () => {
  const next = move(at(0, 3), "next");
  expect(next.then).toEqual({ swapTo: 1, kept: false });
  expect(move(next.moves, "swapped")).toEqual({ moves: at(1, 3, 0), then: null });
  const ended = move(at(1, 3, 0), "ended");
  expect(ended.then).toEqual({ swapTo: 2, kept: false });
  expect(move(ended.moves, "swapped")).toEqual({ moves: at(2, 3, 1), then: null });
});

test("on the last episode, next changes nothing, and the end closes the screen", () => {
  expect(move(at(2, 3, 1), "next")).toEqual({ moves: at(2, 3, 1), then: "say there is no next" });
  expect(move(at(2, 3), "ended").then).toBe("close");
  // A video alone.
  expect(move(at(0, 1), "ended").then).toBe("close");
});

test("previous returns to the player kept, which is then the one of the episode left", () => {
  const back = move(at(1, 3, 0), "previous");
  expect(back.then).toEqual({ swapTo: 0, kept: true });
  const first = move(back.moves, "swapped").moves;
  expect(first).toEqual(at(0, 3, 1));
  expect(move(first, "next").then).toEqual({ swapTo: 1, kept: true });
});

test("previous without a player kept for that episode goes to it all the same", () => {
  // Two previous in a row: the player kept is the one of the episode after.
  expect(move(at(1, 3, 2), "previous").then).toEqual({ swapTo: 0, kept: false });
  // It was kept, but has exited since.
  const { moves } = move(at(1, 3, 0), "kept closed");
  expect(move(moves, "previous").then).toEqual({ swapTo: 0, kept: false });
});

test("on the episode cast, previous changes nothing", () => {
  expect(move(at(0, 3, 1), "previous")).toEqual({ moves: at(0, 3, 1), then: "say there is no previous" });
});

test("moves asked during a swap are taken one after the other, once it is done", () => {
  let { moves } = move(at(0, 3), "next");
  for (const asked of ["next", "next", "previous"] as const) {
    const waiting = move(moves, asked);
    expect(waiting.then).toBeNull();
    moves = waiting.moves;
  }
  const first = move(moves, "swapped");
  expect(first.then).toEqual({ swapTo: 2, kept: false });
  const second = move(first.moves, "swapped");
  expect(second.then).toBe("say there is no next");
  // Nothing swaps then, so the one after is taken at once.
  expect(move(second.moves, "taken").then).toEqual({ swapTo: 1, kept: true });
});

test("an episode that ends while it is leaving the screen does not count as a move", () => {
  const { moves } = move(at(0, 3), "next");
  const ended = move(moves, "ended");
  expect(ended.then).toBeNull();
  expect(move(ended.moves, "swapped")).toEqual({ moves: at(1, 3, 0), then: null });
});

test("a move of the owner that fails goes back to the episode it came from, and drops those waiting", () => {
  for (const [asked, from] of [["next", at(1, 3, 0)], ["previous", at(1, 3, 2)]] as const) {
    const waiting = move(move(from, asked).moves, asked).moves;
    const failed = move(waiting, "failed");
    expect(failed.then).toEqual({ backTo: 1 });
    expect(move(failed.moves, "swapped")).toEqual({ moves: at(1, 3), then: null });
  }
});

test("the screen closes when the episode after one that ended fails, or when there is no going back", () => {
  expect(move(move(at(0, 3), "ended").moves, "failed").then).toBe("close");
  const back = move(move(at(0, 3), "next").moves, "failed").moves;
  expect(move(back, "failed").then).toBe("close");
  // The player of the episode left exited meanwhile.
  const alone = move(move(at(0, 3), "next").moves, "kept closed").moves;
  expect(move(alone, "failed").then).toBe("close");
});
