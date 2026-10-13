import { describe, expect, it } from 'vitest';
import { InMemoryChannelPace } from '../in-memory-channel-pace.js';

const T0 = new Date('2026-10-13T12:00:00.000Z');
const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** ADR-0054 §8: about one message a second per channel. */
describe('the pace of a channel', () => {
  it('lets one post through, then makes the next one wait for its slot a second later', () => {
    const pace = new InMemoryChannelPace();

    expect(pace.reserve('C1', T0)).toBeUndefined();
    expect(pace.reserve('C1', at(300))).toEqual(at(1_000));
    expect(pace.reserve('C1', at(1_000))).toBeUndefined();
  });

  it('paces each channel on its own', () => {
    const pace = new InMemoryChannelPace();

    expect(pace.reserve('C1', T0)).toBeUndefined();
    expect(pace.reserve('C2', T0)).toBeUndefined();
  });

  it('does not wait for a slot left in the future by a clock that went back', () => {
    const pace = new InMemoryChannelPace();
    pace.reserve('C1', at(60_000));

    expect(pace.reserve('C1', T0)).toBeUndefined();
  });
});
