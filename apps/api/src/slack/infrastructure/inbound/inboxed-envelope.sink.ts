import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SlackAck, SlackEnvelope, SlackEnvelopeSink } from '../../application/ports/slack-envelope.js';
import { inboundOf, inboxKeyOf } from './slack-inbound-payloads.js';
import type { InboundEnvelope } from './slack-inbound-payloads.js';
import type { SlackEnvelopeInbox } from './slack-inbound-ports.js';

export interface InboxedEnvelopeSinkDeps {
  readonly inbox: SlackEnvelopeInbox;
  readonly translator: { immediate(inbound: InboundEnvelope): SlackAck | undefined; handle(inbound: InboundEnvelope): Promise<void> };
  readonly tenants: { run<T>(tenantId: TenantId, work: () => T): T };
  /** The organization of the installation: Slack runs in a self-hosted installation only, of one organization (ADR-0054). */
  readonly tenantId: TenantId;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * ADR-0054 §1, SP-19: the sink of the Socket Mode connection. Within Slack's 3 seconds it parses the envelope, records its key in the inbox and answers what
 * the acknowledgement carries; the work (the use case, the answers to the person) runs afterwards, out of the acknowledgement. A redelivered envelope (Slack's
 * retry, or two connections during a hand-over) finds its key and is only acknowledged. An envelope SP-19 does not act on is acknowledged and dropped,
 * unrecorded. The record comes first; an envelope whose work then fails has its key forgotten, so that Slack delivering it again (an event Slack retries,
 * a hand-over) does it, and the translator has told the person it failed. The failure is logged with its class, never with what the envelope carried.
 */
export class InboxedEnvelopeSink implements SlackEnvelopeSink {
  private readonly working = new Set<Promise<void>>();

  constructor(private readonly deps: InboxedEnvelopeSinkDeps) {}

  accept(envelope: SlackEnvelope): Promise<SlackAck | undefined> {
    const inbound = inboundOf(envelope);
    const key = inboxKeyOf(envelope);
    if (inbound === undefined || key === undefined) return Promise.resolve(undefined);
    const { inbox, translator, tenants, tenantId, clock } = this.deps;
    return tenants.run(tenantId, async () => {
      const ack = translator.immediate(inbound);
      if (!(await inbox.firstDelivery(key, clock.now()))) return ack;
      this.track(
        translator.handle(inbound).catch(async (error: unknown) => {
          this.deps.logger.warn('slack_envelope_failed', { envelopeType: envelope.type, error: error instanceof Error ? error.name : 'unknown' });
          await inbox.forget(key).catch(() => this.deps.logger.warn('slack_inbox_forget_failed', { envelopeType: envelope.type }));
        }),
      );
      return ack;
    });
  }

  /** Resolves once the work of every envelope accepted so far is done (shutdown, tests). */
  async idle(): Promise<void> {
    while (this.working.size > 0) await Promise.allSettled([...this.working]);
  }

  private track(work: Promise<void>): void {
    this.working.add(work);
    void work.finally(() => this.working.delete(work));
  }
}
