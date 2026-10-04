/**
 * Holds every caller until `parties` have arrived, once. It makes two requests pass a check ("does the product have a
 * help desk?") BEFORE either writes, so a race is certain instead of hoped for.
 *
 * A party that never arrives (its request failed before reaching the meeting point) must fail the test, not hang the
 * run until the global timeout: each waiter gives up after `timeoutMs`.
 */
export class Rendezvous {
  private arrived = 0;
  private release: () => void = () => undefined;
  private readonly open = new Promise<void>((resolve) => {
    this.release = resolve;
  });

  constructor(
    private readonly parties: number,
    private readonly timeoutMs = 5000,
  ) {}

  async wait(): Promise<void> {
    this.arrived += 1;
    if (this.arrived >= this.parties) this.release();
    let timer: NodeJS.Timeout | undefined;
    const giveUp = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Rendezvous: ${this.parties - this.arrived} of ${this.parties} parties did not arrive within ${this.timeoutMs} ms`)), this.timeoutMs);
    });
    try {
      await Promise.race([this.open, giveUp]);
    } finally {
      clearTimeout(timer);
    }
  }
}
