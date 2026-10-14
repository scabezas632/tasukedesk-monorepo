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
}
