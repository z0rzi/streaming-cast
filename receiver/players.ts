import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { episodesToPrepare, whatToLoad, type ComfortableMarks } from "./ahead.ts";
import { move, type Happened, type Move, type Moves } from "./moves.ts";
import { Player, type Outcome, type PlayerOptions, type PlayRequest, type Settings } from "./player.ts";

/** The video cast, then the episodes found after it. */
type List = {
  episodes: PlayRequest[];
  moves: Moves;
  /** The hidden players of the episodes not reached yet, by place, nearest first. */
  hidden: Map<number, Hidden>;
  /** The places before this one had their turn to get a hidden player. */
  prepared: number;
  /** Who waits to know what became of each move asked and not done yet, in order. */
  answers: ((outcome: Outcome) => void)[];
};

type Hidden = {
  player: Player;
  /** Null until its first turn to load. */
  opening: ReturnType<Player["play"]> | null;
  opened: boolean;
  /** The seconds it was last told to load, or null while it is held. */
  until: number | null;
};

export type PlayersOptions = Omit<PlayerOptions, "hidden"> & {
  /** How many of the next episodes get a hidden player. */
  episodesAhead: number;
  /** When the episode on screen leaves the line to the hidden players. */
  comfortable: ComfortableMarks;
};

/** Between two looks at how far the players are. */
const LOOK_EVERY_MS = 500;
/** Seconds fetched past what is asked, as mpv can stop a little short. */
const LOAD_MARGIN = 2;

/** Long enough for an owner who had left the room. */
const BROKE_OFF_SECONDS = 3600;

const STOPPED = { ok: false as const, error: "Stopped, or replaced by another cast" };

/** The players of the receiver, and its list of episodes. What it is asked goes to the player on screen. */
export class Players {
  /** Every player started and not told to close. */
  private all = new Set<Player>();
  private onScreen: Player | null = null;
  /** The player that left the screen at the last swap, hidden with its episode where it was left. */
  private kept: Player | null = null;
  /** Null when nothing was cast, or once it is over. */
  private list: List | null = null;
  /** Until every player told to close has released the screen. */
  private closing: Promise<unknown> = Promise.resolve();
  private started = 0;
  /** Until the last swap is over. */
  private swapping: Promise<unknown> = Promise.resolve();

  /** Called when the subtitle key is pressed in the window of the player on screen. */
  onSubtitleKey = () => {};
  /** Called once a cast has taken the place of everything there was, or failed, with the addresses still of use. */
  onCastSettled = (_stillOfUse: string[]) => {};

  constructor(private socketDirectory: string, private options: PlayersOptions) {
    if (options.bufferDirectory) mkdirSync(options.bufferDirectory, { recursive: true });
  }

  /** Plays a video in place of everything there was. */
  async play(request: PlayRequest) {
    const swapping = this.list?.moves.swap;
    const moves: Moves = { place: 0, count: 1, kept: null, swap: null, waiting: [] };
    const list: List = { episodes: [request], moves, hidden: new Map(), prepared: 0, answers: [] };
    this.replaceList(list);
    // The same window goes on from one cast to another, unless it is changing hands.
    this.closeAll(swapping ? null : this.onScreen);
    await this.closing;
    if (this.list !== list) return STOPPED;
    const outcome = await this.putOnScreen((this.onScreen ??= this.newPlayer()), request);
    if (this.list !== list) return STOPPED;
    if (outcome.ok) {
      this.showName(list);
      request.onShown?.();
    } else await this.stop();
    // Not when overtaken by another cast: the video before may still be on screen.
    this.onCastSettled(this.list?.episodes.map(({ url }) => url) ?? []);
    return outcome;
  }

  /** Adds an episode at the end of the list. False when there is no list any more. */
  add(episode: PlayRequest): boolean {
    if (!this.list) return false;
    this.list.episodes.push(episode);
    this.list.moves = { ...this.list.moves, count: this.list.episodes.length };
    this.prepare(this.list);
    return true;
  }

  /** Goes to another episode, after the moves asked before. Resolves once it plays, or cannot. */
  move(asked: Move): Promise<Outcome> {
    const { list } = this;
    if (!list) return Promise.resolve({ ok: false, error: "Nothing is playing" });
    return new Promise((resolve) => {
      list.answers.push(resolve);
      this.happened(asked);
    });
  }

  async stop() {
    this.replaceList(null);
    this.closeAll();
    await this.closing;
  }

  /** With the place of the episode on screen, from 1, when there are others. */
  async status() {
    const { place, count } = this.list?.moves ?? { place: 0, count: 0 };
    const status = (await this.onScreen?.status()) ?? { state: "idle" as const };
    return status.state === "idle" || count < 2 ? status : { ...status, place: place + 1, episodes: count };
  }
  async togglePause() {
    await (await this.afterSwap())?.togglePause();
  }
  async seek(seconds: number) {
    await (await this.afterSwap())?.seek(seconds);
  }

  /** Resolves once no swap is under way. */
  async swapped() {
    for (let last; last !== this.swapping; ) await (last = this.swapping);
  }
  /** The player on screen, for a control: one used during a swap waits for it, as a move does. */
  private async afterSwap() {
    const { list } = this;
    await this.swapped();
    return this.list === list ? this.onScreen : null;
  }

  async message(text: string, seconds: number) {
    await this.onScreen?.message(text, seconds);
  }

  async subtitleTracks() {
    return (await this.onScreen?.subtitleTracks()) ?? [];
  }
  async selectSubtitle(id: number) {
    await this.onScreen?.selectSubtitle(id);
  }
  async addSubtitle(path: string, title: string, language: string) {
    await this.onScreen?.addSubtitle(path, title, language);
  }

  private newPlayer(hidden = false) {
    const path = join(this.socketDirectory, `streaming-cast-${process.pid}-${++this.started}.sock`);
    const player = new Player(path, { ...this.options, hidden });
    this.all.add(player);
    const ifOnScreen = (act: () => unknown) => () => {
      if (player === this.onScreen) act();
    };
    player.onSubtitleKey = ifOnScreen(() => this.onSubtitleKey());
    player.onNextKey = ifOnScreen(() => this.move("next"));
    player.onPreviousKey = ifOnScreen(() => this.move("previous"));
    player.onBrokeOff = (reason) => {
      if (player !== this.onScreen) return;
      const why = reason ? ` (${reason})` : "";
      this.message(`The video stopped before its end${why}: cast it again`, BROKE_OFF_SECONDS).catch(console.error);
    };
    player.onEnded = ifOnScreen(() => this.happened("ended"));
    player.onClosed = () => {
      this.all.delete(player);
      const { list } = this;
      // During a swap, either the old player leaves as asked, or the new one fails to play, or the owner quits.
      if (list?.moves.swap && (player === this.kept || player === this.onScreen)) {
        this.endedByOwner(list, player).catch(console.error);
      }
      if (player === this.kept) {
        this.kept = null;
        this.happened("kept closed");
      } else if (player === this.onScreen && !this.list?.moves.swap) this.stop();
      for (const [place, hidden] of this.list?.hidden ?? []) {
        if (hidden.player === player) this.list!.hidden.delete(place);
      }
    };
    return player;
  }

  /** Starts the hidden players that are due. They open nothing before their turn to load. */
  private prepare(list: List) {
    for (const place of episodesToPrepare(list.moves, list.prepared, this.options.episodesAhead)) {
      const player = this.newPlayer(true);
      const first = !list.prepared;
      list.hidden.set(place, { player, opening: null, opened: false, until: null });
      list.prepared = place + 1;
      player.holdLoading().then(() => player.start()).catch((e) => this.giveUp(list, place, player, e));
      if (first) this.loadAhead(list);
    }
  }

  /** Leaves an episode out of loading ahead. It keeps its place in the list. */
  private giveUp(list: List, place: number, player: Player, why: unknown) {
    // Its episode was reached, or its player was told to close.
    if (this.list !== list || list.hidden.get(place)?.player !== player) return;
    console.error(`episode ${place + 1}, loading ahead:`, why);
    list.hidden.delete(place);
    this.close(player).catch(console.error);
  }

  private async loadAhead(list: List) {
    let comfortable = false;
    let of: Player | null = null;
    while (this.list === list) {
      const { onScreen } = this;
      const hidden = [...list.hidden];
      // Said of one episode: the next on screen has to become comfortable itself.
      if (onScreen !== of) comfortable = false;
      of = onScreen;
      const states = await Promise.all(hidden.map(([, { player, opened }]) => (opened ? player.buffered() : null)));
      const ofScreen = await onScreen?.buffered();
      if (this.list !== list) return;
      // Nothing loads during a swap, which has held the players.
      if (ofScreen && onScreen === this.onScreen && !list.moves.swap) {
        const now = whatToLoad({ onScreen: ofScreen, hidden: states, comfortable, marks: this.options.comfortable });
        comfortable = now.comfortable;
        const [place, chosen] = (now.load && hidden[now.load.index]) ?? [];
        this.holdHidden(list, chosen);
        if (chosen && list.hidden.get(place!) === chosen) this.load(list, place!, chosen, now.load!.until);
      }
      await Bun.sleep(LOOK_EVERY_MS);
    }
  }

  private load(list: List, place: number, hidden: Hidden, until: number | null) {
    const { player } = hidden;
    if (until === null) {
      if (hidden.opening) return;
      // In the languages of the episode on screen, as mpv fetches again a track chosen later.
      const opening = this.settingsOf(this.onScreen).then((settings) => player.play(list.episodes[place]!, settings));
      hidden.opening = opening.catch((e) => ({ ok: false as const, error: String(e) }));
      hidden.opening.then((outcome) => {
        hidden.opened = outcome.ok;
        if (!outcome.ok) this.giveUp(list, place, player, outcome.error);
      });
    } else if (hidden.until !== until) {
      hidden.until = until;
      player.resumeLoading(until + LOAD_MARGIN).catch(console.error);
    }
  }

  private holdHidden(list: List, except?: Hidden) {
    for (const hidden of list.hidden.values()) {
      if (hidden === except || hidden.until === null) continue;
      hidden.until = null;
      hidden.player.holdLoading().catch(console.error);
    }
  }

  /** Opens an episode in a player with the screen. */
  private putOnScreen(player: Player, episode: PlayRequest, needsPicture = false, settings?: Settings) {
    return this.shown(player, () => player.play(episode, settings), needsPicture);
  }

  /** Gives the screen to a player that left it, with its episode. */
  private putBack(player: Player, needsPicture: boolean, settings?: Settings) {
    return this.shown(player, async () => (await player.show(settings), { ok: true }), needsPicture);
  }

  /** Gives the screen to a hidden player, whose episode may not be open yet. */
  private reveal({ player, opening }: Hidden, episode: PlayRequest, needsPicture: boolean, settings?: Settings) {
    return this.shown(player, async () => {
      const opened = await opening;
      if (opened && !opened.ok) return opened;
      if (!opened) await player.start();
      await player.show(settings);
      return opened ?? player.play(episode, settings);
    }, needsPicture);
  }

  /** What the owner set in a player; undefined when it has gone. */
  private async settingsOf(player: Player | null) {
    return player?.settings().catch(() => undefined);
  }

  private async shown(player: Player, show: () => ReturnType<Player["play"]>, needsPicture: boolean) {
    try {
      const outcome = await show();
      if (!outcome.ok || !needsPicture || (await player.hasPicture())) return outcome;
      return { ok: false as const, error: "the screen could not be opened" };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Resolves once the player has released the screen. */
  private close(player: Player) {
    this.all.delete(player);
    const closed = player.close();
    this.closing = Promise.all([this.closing, closed]);
    return closed;
  }

  private closeAll(except: Player | null = null) {
    if (this.onScreen !== except) this.onScreen = null;
    this.kept = null;
    for (const player of this.all) if (player !== except) this.close(player);
  }

  private replaceList(list: List | null) {
    const former = this.list;
    this.list = list;
    if (former) this.answerAll(former, STOPPED);
  }

  private answerAll(list: List, outcome: Outcome) {
    for (const answer of list.answers.splice(0)) answer(outcome);
  }

  /** Shows which episode has just got the screen. */
  private showName({ episodes, moves: { place, count } }: List) {
    const { title } = episodes[place]!;
    if (title) this.onScreen?.showName(count > 1 ? `${title} (${place + 1} of ${count})` : title).catch(console.error);
  }

  /** Ends everything if the owner closed this player. True when the list is over, for this reason or another. */
  private async endedByOwner(list: List, player: Player) {
    const byOwner = await player.closedByOwner();
    if (byOwner && this.list === list) await this.stop();
    return this.list !== list;
  }

  /** What the list says to do when this happens. */
  private take(list: List, what: Happened) {
    const { moves, then } = move(list.moves, what);
    list.moves = moves;
    return then;
  }

  private happened(what: Happened) {
    if (!this.list) return;
    if (what === "swapped" && this.list.moves.swap === "asked") this.list.answers.shift()?.({ ok: true });
    const then = this.take(this.list, what);
    if (!then) return;
    if (then === "close") this.stop().catch(console.error);
    else if (then === "say there is no next") this.refuse("There is no next episode");
    else if (then === "say there is no previous") this.refuse("There is no previous episode");
    else if ("swapTo" in then) {
      const { list } = this;
      const swap = this.swap(list, then.swapTo, then.kept);
      this.swapping = swap.catch((e) => this.abandon(list, e)).catch(console.error);
    }
  }

  /** Stops a list whose swap failed in a way not foreseen: the moves after it would wait for ever. */
  private async abandon(list: List, why: unknown) {
    console.error("swap:", why);
    if (this.list !== list) return;
    this.answerAll(list, { ok: false, error: `The swap failed: ${why instanceof Error ? why.message : why}` });
    await this.stop();
  }

  private refuse(why: string) {
    this.message(why, 3).catch(console.error);
    this.list?.answers.shift()?.({ ok: false, error: why });
    this.happened("taken");
  }

  /** Puts an episode on screen in place of another, whose player is then the one kept. */
  private async swap(list: List, place: number, withKept: boolean) {
    const left = this.onScreen!;
    // The player kept is from now on the one of the episode left.
    const which = place > list.moves.kept! ? "next" : "previous";
    this.holdHidden(list);
    const target = withKept ? this.kept : null;
    if (this.kept && !target) this.close(this.kept);
    this.kept = null;
    // A receiver with no screen plays the sound alone.
    const hadPicture = await left.hasPicture();
    const settings = await this.settingsOf(left);
    // Still the player on screen until it has released it, as a key can be pressed again in its window.
    const hidden = await left.hide().then(() => left.holdLoading()).then(() => true, () => false);
    if (this.list !== list || (!hidden && (await this.endedByOwner(list, left)))) return;
    if (hidden) this.kept = left;
    else {
      this.happened("kept closed");
      // It may hang while it still holds the screen.
      await this.close(left);
      if (this.list !== list) return;
    }
    const loadedAhead = target ? undefined : list.hidden.get(place);
    list.hidden.delete(place);
    const player = (this.onScreen = target ?? loadedAhead?.player ?? this.newPlayer());

    // The position of the tab was for the cast alone.
    const episode = { ...list.episodes[place]!, start: undefined };
    const outcome = await (target
      ? this.putBack(player, hadPicture, settings)
      : loadedAhead
        ? this.reveal(loadedAhead, episode, hadPicture, settings)
        : this.putOnScreen(player, episode, hadPicture, settings));
    if (this.list !== list) return;
    if (!outcome.ok) return this.goBack(list, `Could not play the ${which} episode: ${outcome.error}`, hadPicture);
    this.showName(list);
    const lookForSubtitles = await player.lacksSubtitles().catch(() => null);
    if (this.list !== list) return;
    // It answers as long as mpv runs and does not hang.
    if (lookForSubtitles === null) return this.goBack(list, `Could not play the ${which} episode: mpv was closed`, hadPicture);
    episode.onShown?.(lookForSubtitles);
    this.prepare(list);
    this.happened("swapped");
  }

  /** The episode moved to cannot be played: gives the screen back to the player that left it, or closes. */
  private async goBack(list: List, why: string, hadPicture: boolean) {
    if (await this.endedByOwner(list, this.onScreen!)) return;
    console.error(why);
    // Those waiting are dropped with it.
    this.answerAll(list, { ok: false, error: why });
    if (this.take(list, "failed") === "close") return this.stop();
    await this.close(this.onScreen!);
    if (this.list !== list) return;
    // It may have exited meanwhile.
    this.onScreen = this.kept;
    this.kept = null;
    const back = this.onScreen && (await this.putBack(this.onScreen, hadPicture));
    if (this.list !== list) return;
    if (!back?.ok) return this.stop();
    this.showName(list);
    const told = await this.message(why, 8).then(() => true, () => false);
    if (this.list !== list) return;
    if (!told) return this.stop();
    this.happened("swapped");
  }
}
