import type { CaptionGenerator, CaptionWork, CaptionWorkState } from '../../src/knowledge/application/ports/caption-generator.js';

/** A service that writes subtitles when the test says so. */
export class FakeCaptionGenerator implements CaptionGenerator {
  readonly started: CaptionWork[] = [];
  readonly forgotten: string[] = [];
  private readonly states = new Map<string, CaptionWorkState>();
  /** What `start` and `read` fail with, once each. */
  readonly failures: Error[] = [];
  /** What `forget` fails with, once each. */
  readonly refusals: Error[] = [];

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

  forget(id: string): Promise<boolean> {
    const refusal = this.refusals.shift();
    if (refusal !== undefined) return Promise.reject(refusal);
    if (this.states.get(id)?.status === 'WRITING') return Promise.resolve(false);
    if (this.states.delete(id)) this.forgotten.push(id);
    return Promise.resolve(true);
  }

  /** How the work it was given last ends. */
  ends(state: CaptionWorkState): void {
    this.states.set(this.started.at(-1)?.id ?? '', state);
  }
}
