/** What the owner can ask. */
export type Move = "next" | "previous";

/** Where the receiver is in its list of episodes. */
export type Moves = {
  /** The episode on screen, from 0; during a swap, the one it goes to. */
  place: number;
  count: number;
  /** The episode of the player kept for previous, if any; during a swap, the one left. */
  kept: number | null;
  /** The swap under way: asked by the owner, following the end of an episode, or going back after a failure. */
  swap: "asked" | "ended" | "back" | null;
  /** The moves asked during the swap. */
  waiting: Move[];
};

/**
 * "ended" is said of the episode on screen; "swapped" once the episode moved to plays, and "failed" when it
 * cannot; "taken" once a move that swaps nothing was answered; "kept closed" when the player kept has exited.
 */
export type Happened = Move | "ended" | "swapped" | "failed" | "taken" | "kept closed";
export type Then =
  /** `kept`: with the player kept, rather than from the beginning. */
  | { swapTo: number; kept: boolean }
  /** With the player just left. */
  | { backTo: number }
  | "say there is no next"
  | "say there is no previous"
  | "close"
  | null;

/** What to do when something happens. Moves are taken one after the other: one asked during a swap waits for it. */
export function move(moves: Moves, happened: Happened): { moves: Moves; then: Then } {
  switch (happened) {
    case "swapped":
    case "taken": {
      const [first, ...waiting] = moves.waiting;
      const done = { ...moves, swap: null, waiting };
      return first ? move(done, first) : { moves: done, then: null };
    }
    case "failed":
      if (moves.swap !== "asked" || moves.kept === null) return { moves, then: "close" };
      // What was asked meanwhile was asked from an episode never reached.
      return { moves: { ...moves, place: moves.kept, kept: null, swap: "back", waiting: [] }, then: { backTo: moves.kept } };
    case "kept closed":
      return { moves: { ...moves, kept: null }, then: null };
  }
  if (moves.swap) {
    return { moves: happened === "ended" ? moves : { ...moves, waiting: [...moves.waiting, happened] }, then: null };
  }
  const place = happened === "previous" ? moves.place - 1 : moves.place + 1;
  if (place < 0) return { moves, then: "say there is no previous" };
  if (place >= moves.count) return { moves, then: happened === "ended" ? "close" : "say there is no next" };
  return {
    moves: { ...moves, place, kept: moves.place, swap: happened === "ended" ? "ended" : "asked" },
    then: { swapTo: place, kept: moves.kept === place },
  };
}
