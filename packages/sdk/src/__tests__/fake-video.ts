import { vi } from 'vitest';
import type { VideoElement } from '../article-video.js';

/** What a `<video>` does with what it is told, as the HTML standard says: a new address stops it, at its usual speed and at the start. */
export class FakeVideo implements VideoElement {
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  duration = Number.NaN;
  volume = 1;
  muted = false;
  error: unknown = null;
  refuses = false;
  /** The language of each of its tracks. */
  readonly tracks: string[] = [];
  readonly textTracks = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  private address = '';
  private readonly heard = new Map<string, Set<() => void>>();

  get src(): string {
    return this.address;
  }
  set src(url: string) {
    [this.address, this.paused, this.currentTime, this.playbackRate, this.error] = [url, true, 0, 1, null];
  }
  play(): Promise<void> {
    if (this.refuses) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    this.fire('play');
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
    this.fire('pause');
  }
  load(): void {
    this.src = '';
  }
  removeAttribute(): void {
    this.address = '';
  }
  addTextTrack(_kind: 'subtitles', _label: string, language: string) {
    this.tracks.push(language);
    return { mode: 'disabled' as const, addCue: () => undefined, removeCue: () => undefined };
  }
  addEventListener(type: string, listener: () => void): void {
    this.heard.set(type, (this.heard.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void): void {
    this.heard.get(type)?.delete(listener);
  }
  fire(type: string): void {
    for (const listener of [...(this.heard.get(type) ?? [])]) listener();
  }
  /** Its address stopped working. Chrome stops a video that played, and says so after the error; at times it is already stopped when it says the error. */
  fails(stopped: 'before' | 'after' = 'after'): void {
    const played = !this.paused;
    this.error = { code: 4 };
    if (stopped === 'before') this.paused = true;
    this.fire('error');
    if (played) this.pause();
  }
  get listeners(): number {
    return [...this.heard.values()].reduce((all, some) => all + some.size, 0);
  }
  /** Its data arrived and it plays, `at` that second. */
  plays(at = this.currentTime): void {
    this.fire('loadedmetadata');
    this.fire('playing');
    this.moves(at);
  }
  moves(at: number): void {
    this.currentTime = at;
    this.fire('timeupdate');
  }
  seeks(at: number): void {
    this.currentTime = at;
    this.fire('seeking');
  }
}
