import { beforeEach, expect, it } from 'vitest';
import type { SlackChannelBindings } from '../../../application/ports/slack-channels.js';
import type { SlackChannelBinding } from '../../../domain/slack-channel-binding.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const AT = new Date('2026-10-13T12:00:00.000Z');
const LATER = new Date('2026-10-13T13:00:00.000Z');

export const aBinding = (overrides: Partial<SlackChannelBinding> = {}): SlackChannelBinding => ({ key: `PRODUCT:${PRODUCT}`, channelId: 'C0SUPPORT', channelName: 'soporte', external: false, updatedAt: AT, ...overrides });

/** The contract of `SlackChannelBindings`, run against the in-memory twin and the Mongo store. `run` executes inside the organization under test. */
export function slackChannelBindingsContract(make: () => Promise<SlackChannelBindings>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let bindings: SlackChannelBindings;
  beforeEach(async () => {
    bindings = await make();
  });

  it('keeps one channel per product, team and the triage queue', () =>
    run(async () => {
      await bindings.put(aBinding());
      await bindings.put(aBinding({ key: `TEAM:${TEAM}`, channelId: 'G0TECH', channelName: 'tecnologia' }));
      await bindings.put(aBinding({ key: 'TRIAGE', channelId: 'C0TRIAGE', channelName: 'triage', external: true }));

      expect(await bindings.find(`PRODUCT:${PRODUCT}`)).toEqual(aBinding());
      expect(await bindings.find(`TEAM:${TEAM}`)).toMatchObject({ channelId: 'G0TECH' });
      expect(await bindings.find('TRIAGE')).toMatchObject({ channelId: 'C0TRIAGE', external: true });
    }));

  it('names the teams a channel was chosen for (ADR-0056 §3), and none for a product or triage channel', () =>
    run(async () => {
      const second = '00000000-0000-7000-8000-0000000000b2';
      await bindings.put(aBinding());
      await bindings.put(aBinding({ key: `TEAM:${TEAM}`, channelId: 'G0TECH', channelName: 'tecnologia' }));
      await bindings.put(aBinding({ key: `TEAM:${second}`, channelId: 'G0TECH', channelName: 'tecnologia' }));
      await bindings.put(aBinding({ key: 'TRIAGE', channelId: 'C0TRIAGE', channelName: 'triage' }));

      expect([...(await bindings.teamsAt('G0TECH'))].sort()).toEqual([TEAM, second]);
      expect(await bindings.teamsAt('C0SUPPORT')).toEqual([]);
      expect(await bindings.teamsAt('C0TRIAGE')).toEqual([]);
      expect(await bindings.teamsAt('C0UNKNOWN')).toEqual([]);
    }));

  it('replaces the channel of a key, and forgets it on removal', () =>
    run(async () => {
      await bindings.put(aBinding());
      await bindings.put(aBinding({ channelId: 'C0OTHER', channelName: 'otro', updatedAt: LATER }));
      expect(await bindings.find(`PRODUCT:${PRODUCT}`)).toEqual(aBinding({ channelId: 'C0OTHER', channelName: 'otro', updatedAt: LATER }));

      await bindings.remove(`PRODUCT:${PRODUCT}`);
      await bindings.remove(`PRODUCT:${PRODUCT}`);
      expect(await bindings.find(`PRODUCT:${PRODUCT}`)).toBeUndefined();
    }));
}
