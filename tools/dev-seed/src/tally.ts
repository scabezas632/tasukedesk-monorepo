import { TasukeApiError } from '@tasuke/sdk';

/**
 * What a run created, and what it could not. The API is the only judge of what is allowed, so a step the API refuses is reported
 * (its status and code, never a message or a name: golden rule 7 reaches the logs) and the run goes on.
 */
export class Tally {
  private readonly counts = new Map<string, number>();
  private readonly skips = new Map<string, number>();

  add(key: string, amount = 1): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + amount);
  }

  count(key: string): number {
    return this.counts.get(key) ?? 0;
  }

  skip(step: string, reason: string): void {
    const line = `${step}: ${reason}`;
    this.skips.set(line, (this.skips.get(line) ?? 0) + 1);
  }

  get created(): readonly (readonly [string, number])[] {
    return [...this.counts.entries()];
  }

  get skipped(): readonly (readonly [string, number])[] {
    return [...this.skips.entries()];
  }

  /**
   * Runs a step the seed can do without. When the API refuses it, the refusal is counted as a skip and `undefined` comes back;
   * anything else (the API is down, a bug) is not a refusal and goes on to the caller.
   */
  async attempt<T>(step: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof TasukeApiError) {
        this.skip(step, `HTTP ${String(error.status)} ${error.code}`);
        return undefined;
      }
      throw error;
    }
  }

  /** Like `attempt` for a step with nothing to return (many calls answer 204): true when the API accepted it. */
  async succeeded(step: string, run: () => Promise<unknown>): Promise<boolean> {
    return (await this.attempt(step, async () => (await run(), true))) === true;
  }
}
