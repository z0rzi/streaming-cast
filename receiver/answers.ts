type Delays = {
  /** Milliseconds after which the caller is told to come back. */
  answerWithin: number;
  /** Milliseconds an answer is kept once it is ready, when nobody comes back for it. */
  keptFor: number;
};

/** The browser stops an extension that waits over 30 s for an answer, so a slow one is fetched in several calls. */
export class SlowAnswers {
  private waiting = new Map<string, Promise<unknown>>();

  constructor(private delays: Delays = { answerWithin: 20_000, keptFor: 60_000 }) {}

  /** What the work gives, or `{ pending: id }` when it takes long: the id is the one to fetch it with. */
  of(work: Promise<unknown>): Promise<unknown> {
    return this.answer(work, crypto.randomUUID());
  }

  /** The same for an answer that was pending; undefined when it is not known, or forgotten. */
  fetch(id: string): Promise<unknown> | undefined {
    const work = this.waiting.get(id);
    return work && this.answer(work, id);
  }

  private async answer(work: Promise<unknown>, id: string) {
    const pending = Symbol();
    try {
      const result = await Promise.race([work, Bun.sleep(this.delays.answerWithin).then(() => pending)]);
      if (result !== pending) {
        this.waiting.delete(id);
        return result;
      }
    } catch (e) {
      this.waiting.delete(id);
      throw e;
    }
    if (!this.waiting.has(id)) {
      this.waiting.set(id, work);
      const forgetLater = () => void setTimeout(() => this.waiting.delete(id), this.delays.keptFor);
      work.then(forgetLater, forgetLater);
    }
    return { pending: id };
  }
}
