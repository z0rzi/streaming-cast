import type { ComfortableMarks } from "./ahead.ts";

type Environment = Record<string, string | undefined>;

/** About 1 kB, with which a video still plays. With none, mpv stays on the first picture. */
const SMALLEST_BUFFER_GB = 0.000001;
const COMFORTABLE: ComfortableMarks = { from: 300, under: 120 };

/** The numbers among the receiver's settings. Throws at the first that cannot be used, by its name and value. */
export function numberSettings(env: Environment) {
  const from = numberSetting(env, "CAST_COMFORTABLE_FROM", COMFORTABLE.from, 0);
  const under = numberSetting(env, "CAST_COMFORTABLE_UNDER", COMFORTABLE.under, 0);
  // Between the two, the episode on screen would turn comfortable and back at each look at it.
  if (under > from) {
    throw new Error(
      `CAST_COMFORTABLE_UNDER (${under}, by default ${COMFORTABLE.under}) is above CAST_COMFORTABLE_FROM (${from}, by default ${COMFORTABLE.from})`,
    );
  }
  const bufferGB = numberSetting(env, "CAST_BUFFER_GB", 3, SMALLEST_BUFFER_GB);
  // Elsewhere it means "no limit", but mpv takes no such size.
  if (bufferGB === Infinity) throw new Error(`CAST_BUFFER_GB is "${env.CAST_BUFFER_GB}", which is not a size`);
  return {
    port: numberSetting(env, "CAST_PORT", 8765, 0),
    episodesAhead: numberSetting(env, "CAST_LOAD_AHEAD", 4, 0),
    // mpv reads whole numbers only.
    bufferBytes: Math.round(bufferGB * 1024 ** 3),
    loadSpeed: numberSetting(env, "CAST_LOAD_SPEED", 2, 0),
    comfortable: { from, under },
  };
}

function numberSetting(env: Environment, name: string, byDefault: number, minimum: number): number {
  const text = env[name]?.trim();
  if (!text) return byDefault;
  const value = Number(text);
  if (Number.isNaN(value)) throw new Error(`${name} is "${text}", which is not a number`);
  if (value < minimum) throw new Error(`${name} is "${text}", under its minimum of ${minimum}`);
  return value;
}
