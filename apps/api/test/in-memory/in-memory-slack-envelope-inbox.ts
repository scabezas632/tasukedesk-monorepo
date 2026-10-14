import type { SlackEnvelopeInbox } from '../../src/slack/infrastructure/inbound/slack-inbound-ports.js';

/** The in-memory twin of `MongoSlackEnvelopeInbox`: one organization. */
export class InMemorySlackEnvelopeInbox implements SlackEnvelopeInbox {
  readonly keys = new Set<string>();

  firstDelivery(key: string): Promise<boolean> {
    if (this.keys.has(key)) return Promise.resolve(false);
    this.keys.add(key);
    return Promise.resolve(true);
  }

  forget(key: string): Promise<void> {
    this.keys.delete(key);
    return Promise.resolve();
  }
}
