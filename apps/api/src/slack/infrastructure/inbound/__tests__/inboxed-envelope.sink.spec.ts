import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemorySlackEnvelopeInbox } from '../../../../../test/in-memory/in-memory-slack-envelope-inbox.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import type { SlackAck, SlackEnvelope } from '../../../application/ports/slack-envelope.js';
import { InboxedEnvelopeSink } from '../inboxed-envelope.sink.js';
import type { InboundEnvelope } from '../slack-inbound-payloads.js';
import { SlackAction, SlackView } from '../slack-actions.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';

/** Records what reaches it, and in which organization; can be made to fail, or to hold its work until released. */
class FakeTranslator {
  readonly handled: Array<{ readonly inbound: InboundEnvelope; readonly tenant: string }> = [];
  failing = false;
  ack: SlackAck | undefined;
  private release: (() => void) | undefined;
  hold(): void {
    this.held = new Promise<void>((resolve) => (this.release = resolve));
  }
  free(): void {
    this.release?.();
  }
  private held: Promise<void> = Promise.resolve();
  constructor(private readonly tenants: TenantContext) {}
  immediate(): SlackAck | undefined {
    return this.ack;
  }
  async handle(inbound: InboundEnvelope): Promise<void> {
    await this.held;
    if (this.failing) throw new TypeError('down');
    this.handled.push({ inbound, tenant: this.tenants.current() });
  }
}

const threadMessage = (eventId: string, envelopeId = `env-${eventId}`): SlackEnvelope => ({
  envelopeId,
  type: 'events_api',
  eventId,
  payload: { type: 'event_callback', event_id: eventId, event: { type: 'message', user: 'U0ADA', channel: 'C0SUPPORT', ts: '2.0', thread_ts: '1.0', text: 'CANARY-NOTE' } },
});
const pressed = (envelopeId: string): SlackEnvelope => ({
  envelopeId,
  type: 'interactive',
  eventId: undefined,
  payload: {
    type: 'block_actions',
    user: { id: 'U0ADA' },
    trigger_id: 't1',
    container: { channel_id: 'C0SUPPORT', message_ts: '1.0' },
    actions: [{ action_id: SlackAction.TAKE_TICKET, value: JSON.stringify({ ticketId: TICKET }) }],
  },
});

const sinkOf = () => {
  const tenants = new TenantContext();
  const translator = new FakeTranslator(tenants);
  const inbox = new InMemorySlackEnvelopeInbox();
  const logger = new FakeAppLogger();
  const sink = new InboxedEnvelopeSink({ inbox, translator, tenants, tenantId: TEST_TENANT_ID, clock: new FakeClock(new Date('2026-10-13T12:00:00.000Z')), logger });
  return { sink, translator, inbox, logger };
};

/** ADR-0054 §1: each envelope is recorded in the inbox before it is acknowledged, and done after; a redelivered one is acknowledged and done nothing with. */
describe('the inbox of the Slack envelopes', () => {
  it('records the envelope, answers at once, and does it afterwards in the organization of the installation', async () => {
    const { sink, translator, inbox } = sinkOf();
    translator.hold();

    expect(await sink.accept(pressed('env-1'))).toBeUndefined();
    expect(inbox.keys).toEqual(new Set(['envelope:env-1']));
    expect(translator.handled).toEqual([]); // the acknowledgement does not wait for the work

    translator.free();
    await sink.idle();
    expect(translator.handled).toEqual([{ inbound: expect.objectContaining({ kind: 'ACTION', action: SlackAction.TAKE_TICKET }), tenant: TEST_TENANT_ID }]);
  });

  it('does a redelivered event once: by its event id, whatever envelope brings it again', async () => {
    const { sink, translator } = sinkOf();

    await sink.accept(threadMessage('Ev1', 'env-a'));
    await sink.accept(threadMessage('Ev1', 'env-b'));
    await sink.accept(pressed('env-1'));
    await sink.accept(pressed('env-1'));
    await sink.idle();

    expect(translator.handled.map((done) => done.inbound.kind)).toEqual(['THREAD_MESSAGE', 'ACTION']);
  });

  it('answers what the translator decides at once, also for a redelivery', async () => {
    const { sink, translator } = sinkOf();
    translator.ack = { response_action: 'update' };
    const submission: SlackEnvelope = {
      envelopeId: 'env-v',
      type: 'interactive',
      eventId: undefined,
      payload: { type: 'view_submission', user: { id: 'U0ADA' }, view: { callback_id: SlackView.REPLY_COMPOSE, private_metadata: JSON.stringify({ ticketId: TICKET, channelId: 'C0SUPPORT' }), state: { values: {} } } },
    };

    expect(await sink.accept(submission)).toEqual({ response_action: 'update' });
    expect(await sink.accept(submission)).toEqual({ response_action: 'update' });
  });

  it('acknowledges and drops what it does not act on, without recording it', async () => {
    const { sink, translator, inbox } = sinkOf();

    await sink.accept({ envelopeId: 'env-x', type: 'events_api', eventId: 'Ev9', payload: { type: 'event_callback', event: { type: 'message', subtype: 'message_changed', channel: 'C0SUPPORT' } } });
    await sink.accept({ envelopeId: 'env-y', type: 'slash_commands', eventId: undefined, payload: { command: '/tasuke' } });
    await sink.idle();

    expect(inbox.keys.size).toBe(0);
    expect(translator.handled).toEqual([]);
  });

  it('logs a failure of the work with its class only, never what the envelope carried', async () => {
    const { sink, translator, logger } = sinkOf();
    translator.failing = true;

    await sink.accept(threadMessage('Ev2'));
    await sink.idle();

    expect(logger.warnings).toEqual([{ event: 'slack_envelope_failed', fields: { envelopeType: 'events_api', error: 'TypeError' } }]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });

  it('forgets the key of an envelope whose work failed, so that Slack delivering it again does it', async () => {
    const { sink, translator, inbox } = sinkOf();
    translator.failing = true;
    await sink.accept(threadMessage('Ev3'));
    await sink.idle();
    expect(inbox.keys.size).toBe(0);

    translator.failing = false;
    await sink.accept(threadMessage('Ev3', 'env-retry'));
    await sink.idle();
    expect(translator.handled.map((done) => done.inbound.kind)).toEqual(['THREAD_MESSAGE']);
  });
});
