import { beforeEach, expect, it } from 'vitest';
import type { SlackEnvelopeInbox } from '../../inbound/slack-inbound-ports.js';

const T0 = new Date('2026-10-13T12:00:00.000Z');

/** The contract of `SlackEnvelopeInbox` (ADR-0054 §1), run against the in-memory twin and the Mongo store. `run` executes inside the organization. */
export function slackEnvelopeInboxContract(make: () => Promise<SlackEnvelopeInbox>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let inbox: SlackEnvelopeInbox;
  beforeEach(async () => {
    inbox = await make();
  });

  it('takes a key once: a redelivered envelope is not taken again', () =>
    run(async () => {
      expect(await inbox.firstDelivery('event:Ev1', T0)).toBe(true);
      expect(await inbox.firstDelivery('event:Ev1', T0)).toBe(false);
      expect(await inbox.firstDelivery('envelope:Ev1', T0)).toBe(true);
    }));

  it('takes a forgotten key again: an envelope whose work failed can be done when Slack delivers it again', () =>
    run(async () => {
      await inbox.firstDelivery('event:Ev2', T0);
      await inbox.forget('event:Ev2');
      await inbox.forget('event:unknown');

      expect(await inbox.firstDelivery('event:Ev2', T0)).toBe(true);
    }));
}
