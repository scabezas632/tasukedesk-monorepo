import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import type { SlackAck, SlackEnvelope, SlackEnvelopeSink } from '../../../application/ports/slack-envelope.js';
import { deliverEnvelope } from '../socket-mode.opener.js';

class Sink implements SlackEnvelopeSink {
  readonly accepted: SlackEnvelope[] = [];
  failing = false;
  answer: SlackAck | undefined;
  accept(envelope: SlackEnvelope): Promise<SlackAck | undefined> {
    if (this.failing) return Promise.reject(new TypeError('down'));
    this.accepted.push(envelope);
    return Promise.resolve(this.answer);
  }
}

/** ADR-0054 §1: each envelope is handed to the sink and only then acknowledged, within Slack's 3 seconds; work happens later. */
describe('delivering a Socket Mode envelope', () => {
  it('hands the envelope to the sink, with the event id of an Events API envelope, then acknowledges it', async () => {
    const sink = new Sink();
    const order: string[] = [];
    const ack = (): Promise<void> => Promise.resolve(void order.push(`ack after ${sink.accepted.length}`));

    await deliverEnvelope({ ack, envelope_id: 'env-1', type: 'events_api', body: { event_id: 'Ev1', event: { type: 'message', text: 'CANARY-BODY' } } }, sink, new FakeAppLogger());

    expect(sink.accepted).toEqual([{ envelopeId: 'env-1', type: 'events_api', eventId: 'Ev1', payload: { event_id: 'Ev1', event: { type: 'message', text: 'CANARY-BODY' } } }]);
    expect(order).toEqual(['ack after 1']);
  });

  it('acknowledges an interaction, which has no event id', async () => {
    const sink = new Sink();
    let acked = false;

    await deliverEnvelope({ ack: () => Promise.resolve(void (acked = true)), envelope_id: 'env-2', type: 'interactive', body: { type: 'block_actions' } }, sink, new FakeAppLogger());

    expect(sink.accepted[0]?.eventId).toBeUndefined();
    expect(acked).toBe(true);
  });

  it('acknowledges with what the sink answers (a modal that moves on to its next view, SP-19)', async () => {
    const sink = new Sink();
    sink.answer = { response_action: 'update', view: { type: 'modal' } };
    const acks: unknown[] = [];

    await deliverEnvelope({ ack: (response) => Promise.resolve(void acks.push(response)), envelope_id: 'env-4', type: 'interactive', body: { type: 'view_submission' } }, sink, new FakeAppLogger());

    expect(acks).toEqual([{ response_action: 'update', view: { type: 'modal' } }]);
  });

  it('does not acknowledge an envelope the sink could not take, so Slack delivers it again, and logs a code without its content', async () => {
    const sink = new Sink();
    sink.failing = true;
    const logger = new FakeAppLogger();
    let acked = false;

    await deliverEnvelope({ ack: () => Promise.resolve(void (acked = true)), envelope_id: 'env-3', type: 'events_api', body: { event_id: 'Ev3', event: { text: 'CANARY-BODY' } } }, sink, logger);

    expect(acked).toBe(false);
    expect(logger.warnings).toEqual([{ event: 'slack_envelope_not_accepted', fields: { envelopeType: 'events_api', error: 'TypeError' } }]);
    expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
  });
});
