import { describe, expect, it } from 'vitest';
import { InMemoryHomePublishPace } from '../in-memory-home-publish-pace.js';

const T0 = new Date('2026-10-20T12:00:00.000Z');
const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** ADR-0074 §5: `views.publish` at its own pace, below Slack's tier 4 (about one a second per installation); opening and Refresh go first. */
describe('the pace of the Home publications', () => {
  it('lets one queued publication through, then gives each next one a slot of its own a second apart', () => {
    const pace = new InMemoryHomePublishPace();

    expect(pace.reserve('org', T0, 'a')).toBeUndefined();
    expect(pace.reserve('org', T0, 'b')).toEqual(at(1_000));
    expect(pace.reserve('org', T0, 'c')).toEqual(at(2_000));
    // b wakes early: its slot is still its own.
    expect(pace.reserve('org', at(500), 'b')).toEqual(at(1_000));
    expect(pace.reserve('org', at(1_000), 'b')).toBeUndefined();
    expect(pace.reserve('org', at(2_000), 'c')).toBeUndefined();
  });

  it('lets an opening or a Refresh go at once and the queued ones yield their next slot to it', () => {
    const pace = new InMemoryHomePublishPace();

    pace.takeNow('org', T0);

    expect(pace.reserve('org', at(200), 'a')).toEqual(at(1_000));
  });

  it('holds every queued publication until the instant Slack asked to wait for (a 429)', () => {
    const pace = new InMemoryHomePublishPace();
    expect(pace.reserve('org', T0, 'a')).toBeUndefined();
    expect(pace.reserve('org', T0, 'b')).toEqual(at(1_000));

    pace.pauseUntil('org', at(30_000));

    expect(pace.reserve('org', at(1_000), 'b')).toEqual(at(30_000));
    expect(pace.reserve('org', at(1_000), 'c')).toEqual(at(31_000));
    expect(pace.reserve('org', at(30_000), 'b')).toBeUndefined();
  });

  it('paces each installation on its own', () => {
    const pace = new InMemoryHomePublishPace();

    expect(pace.reserve('org', T0, 'a')).toBeUndefined();
    expect(pace.reserve('other', T0, 'a')).toBeUndefined();
  });

  it('does not wait for a slot left in the future by a clock that went back', () => {
    const pace = new InMemoryHomePublishPace();
    pace.reserve('org', at(60_000), 'a');

    expect(pace.reserve('org', T0, 'b')).toBeUndefined();
  });

  it('forgets a pause asked for before a clock that went back', () => {
    const pace = new InMemoryHomePublishPace();
    pace.takeNow('org', at(60_000));
    pace.pauseUntil('org', at(90_000));

    expect(pace.reserve('org', T0, 'a')).toBeUndefined();
  });
});
