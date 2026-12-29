import type { CaptionGenerator, CaptionWork, CaptionWorkState } from '../../src/knowledge/application/ports/caption-generator.js';

/** A service that writes subtitles when the test says so. */
export class FakeCaptionGenerator implements CaptionGenerator {
  readonly started: CaptionWork[] = [];
  readonly forgotten: string[] = [];
  private readonly states = new Map<string, CaptionWorkState>();
  /** What `start` and `read` fail with, once each. */
  readonly failures: Error[] = [];

  start(work: CaptionWork): Promise<void> {
    const failure = this.failures.shift();
    if (failure !== undefined) return Promise.reject(failure);
    this.started.push(work);
    this.states.set(work.id, { status: 'WRITING' });
    return Promise.resolve();
  }

  read(id: string): Promise<CaptionWorkState> {
    const state = this.states.get(id);
    const failure = state === undefined ? undefined : this.failures.shift();
    return failure === undefined ? Promise.resolve(state ?? { status: 'UNKNOWN' }) : Promise.reject(failure);
  }

  forget(id: string): Promise<void> {
    this.forgotten.push(id);
    this.states.delete(id);
    return Promise.resolve();
  }

  /** How the work it was given last ends. */
  ends(state: CaptionWorkState): void {
    this.states.set(this.started.at(-1)?.id ?? '', state);
  }
}
