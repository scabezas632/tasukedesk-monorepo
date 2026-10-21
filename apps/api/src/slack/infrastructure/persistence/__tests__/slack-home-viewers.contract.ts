import { beforeEach, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import type { SlackHomeViewers } from '../../../application/ports/slack-home.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const GRACE = '00000000-0000-7000-8000-0000000000a2';
const T0 = TTL_SAFE_EPOCH;
const later = (ms: number): Date => new Date(T0.getTime() + ms);

/** The contract of `SlackHomeViewers` (ADR-0074 §5), run against the in-memory twin and the Mongo store. `run` executes inside the organization. */
export function slackHomeViewersContract(make: () => Promise<SlackHomeViewers>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let viewers: SlackHomeViewers;
  beforeEach(async () => {
    viewers = await make();
  });

  it('finds the Slack users who opened the Home as one of the agents since an instant', () =>
    run(async () => {
      await viewers.opened('U0ADA', ADA, T0);
      await viewers.opened('U0GRACE', GRACE, later(1_000));

      expect(await viewers.slackUsersOf([ADA], T0)).toEqual(['U0ADA']);
      expect((await viewers.slackUsersOf([ADA, GRACE], T0)).sort()).toEqual(['U0ADA', 'U0GRACE']);
      expect(await viewers.slackUsersOf([GRACE], later(1_001))).toEqual([]);
      expect(await viewers.slackUsersOf([], T0)).toEqual([]);
    }));

  it('keeps one entry per Slack user: a later opening moves it on, as the agent it maps to now', () =>
    run(async () => {
      await viewers.opened('U0ADA', ADA, T0);
      await viewers.opened('U0ADA', GRACE, later(5_000));

      expect(await viewers.slackUsersOf([ADA], T0)).toEqual([]);
      expect(await viewers.slackUsersOf([GRACE], later(5_000))).toEqual(['U0ADA']);
    }));

  it('never moves an entry back to an earlier opening', () =>
    run(async () => {
      await viewers.opened('U0ADA', ADA, later(5_000));
      await viewers.opened('U0ADA', ADA, T0);

      expect(await viewers.slackUsersOf([ADA], later(5_000))).toEqual(['U0ADA']);
    }));

  it('forgets a Slack user who maps to no agent now', () =>
    run(async () => {
      await viewers.opened('U0ADA', ADA, T0);
      await viewers.forget('U0ADA');
      await viewers.forget('U0UNKNOWN');

      expect(await viewers.slackUsersOf([ADA], T0)).toEqual([]);
    }));
}
