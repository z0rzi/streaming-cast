import type { Buffered } from "./player.ts";

/** In seconds fetched ahead of the episode on screen: comfortable `from` one, and until it is `under` the other. */
export type ComfortableMarks = { from: number; under: number };

/** The shares of its length each hidden player loads, one pass after the other. */
const PASSES = [0.25, 0.5];

/** Which hidden player may load, if any: one at a time, and only while the episode on screen is comfortable. */
export function whatToLoad(now: {
  onScreen: Buffered;
  /** Nearest episode first; null for one not opened yet. */
  hidden: (Buffered | null)[];
  /** Whether the episode on screen was comfortable so far. */
  comfortable: boolean;
  marks: ComfortableMarks;
}): {
  comfortable: boolean;
  /** `until`: the seconds to hold; null to open the episode, which tells its length. */
  load: { index: number; until: number | null } | null;
} {
  const { onScreen, hidden, marks } = now;
  const comfortable = onScreen.toEnd || onScreen.ahead >= (now.comfortable ? marks.under : marks.from);
  if (!comfortable) return { comfortable, load: null };
  for (const share of PASSES) {
    for (const [index, episode] of hidden.entries()) {
      if (!episode) return { comfortable, load: { index, until: null } };
      if (episode.toEnd || episode.full || !episode.length) continue;
      const until = share * episode.length;
      if (episode.ahead < until) return { comfortable, load: { index, until } };
    }
  }
  return { comfortable, load: null };
}

/**
 * The places in the list whose episode is to get its hidden player now: each gets one once, when it is
 * among the `ahead` that follow the one on screen. Those before `prepared` had their turn.
 */
export function episodesToPrepare(list: { place: number; count: number }, prepared: number, ahead: number): number[] {
  const first = Math.max(prepared, list.place + 1);
  const end = Math.min(list.count, list.place + 1 + ahead);
  return Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i);
}
