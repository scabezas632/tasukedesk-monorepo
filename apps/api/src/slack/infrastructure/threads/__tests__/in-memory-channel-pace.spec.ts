import { describe, expect, it } from 'vitest';
import { InMemoryChannelPace } from '../in-memory-channel-pace.js';

const T0 = new Date('2026-10-13T12:00:00.000Z');
const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** ADR-0054 §8: about one message a second per channel. */
describe('the pace of a channel', () => {
  it('lets one post through, then makes the next one wait for its slot a second later', () => {
    const pace = new InMemoryChannelPace();

    expect(pace.reserve('C1', T0, 'a')).toBeUndefined();
    expect(pace.reserve('C1', at(300), 'b')).toEqual(at(1_000));
    expect(pace.reserve('C1', at(1_000), 'b')).toBeUndefined();
  });

  it('gives each waiting post a slot of its own, kept for it, so a burst runs once per post instead of all waking at once', () => {
    const pace = new InMemoryChannelPace();

    expect(pace.reserve('C1', T0, 'a')).toBeUndefined();
    expect(pace.reserve('C1', T0, 'b')).toEqual(at(1_000));
    expect(pace.reserve('C1', T0, 'c')).toEqual(at(2_000));

    // c wakes early (another run of the scheduler): its slot is still its own, and b's is not taken from it.
    expect(pace.reserve('C1', at(1_000), 'c')).toEqual(at(2_000));
    expect(pace.reserve('C1', at(1_000), 'b')).toBeUndefined();
    expect(pace.reserve('C1', at(1_000), 'd')).toEqual(at(3_000));
    expect(pace.reserve('C1', at(2_000), 'c')).toBeUndefined();
  });

  it('paces each channel on its own', () => {
    const pace = new InMemoryChannelPace();

    expect(pace.reserve('C1', T0, 'a')).toBeUndefined();
    expect(pace.reserve('C2', T0, 'a')).toBeUndefined();
  });

  it('does not wait for a slot left in the future by a clock that went back', () => {
    const pace = new InMemoryChannelPace();
    pace.reserve('C1', at(60_000), 'a');
    pace.reserve('C1', at(60_000), 'b');

    expect(pace.reserve('C1', T0, 'c')).toBeUndefined();
    expect(pace.reserve('C1', T0, 'b')).toEqual(at(1_000));
  });

  it('forgets the channels whose slot passed once it keeps too many, never one with a post still waiting', () => {
    const pace = new InMemoryChannelPace(1_000, 2);
    pace.reserve('C1', T0, 'a');
    pace.reserve('C1', T0, 'b');
    pace.reserve('C2', T0, 'a');

    pace.reserve('C3', at(1_500), 'a');

    expect(pace.size()).toBe(2);
    expect(pace.reserve('C1', at(1_500), 'b')).toBeUndefined();
  });
});
