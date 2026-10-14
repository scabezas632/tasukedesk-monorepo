import { describe, expect, it } from 'vitest';
import type { SlackEnvelope } from '../../../application/ports/slack-envelope.js';
import { SlackAction, SlackView } from '../slack-actions.js';
import { inboundOf, inboxKeyOf } from '../slack-inbound-payloads.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const event = (fields: Record<string, unknown>): SlackEnvelope => ({
  envelopeId: 'env-1',
  type: 'events_api',
  eventId: 'Ev1',
  payload: { type: 'event_callback', event_id: 'Ev1', event: { type: 'message', user: 'U0ADA', channel: 'C0SUPPORT', ts: '2.0', thread_ts: '1.0', text: 'hola', ...fields } },
});
const interactive = (payload: Record<string, unknown>): SlackEnvelope => ({ envelopeId: 'env-2', type: 'interactive', eventId: undefined, payload });

/** SP-19: what is understood of an envelope at the boundary; the rest is acknowledged and dropped. */
describe('the envelopes SP-19 acts on', () => {
  it('reads a person\'s message in a thread, with how many files it carried', () => {
    expect(inboundOf(event({ subtype: 'file_share', files: [{}, {}] }))).toEqual({ kind: 'THREAD_MESSAGE', userId: 'U0ADA', channelId: 'C0SUPPORT', threadTs: '1.0', text: 'hola', files: 2 });
    expect(inboundOf(event({ subtype: 'thread_broadcast' }))).toMatchObject({ kind: 'THREAD_MESSAGE' });
  });

  it.each([
    ['a bot\'s post (Tasuke\'s own mirror among them)', { bot_id: 'B0BOT' }],
    ['an edit after the fact (docs/06)', { subtype: 'message_changed' }],
    ['a deletion after the fact (docs/06)', { subtype: 'message_deleted' }],
    ['a message outside a thread', { thread_ts: undefined }],
    ['the parent of a thread', { ts: '1.0' }],
    ['a message without a user', { user: undefined }],
  ])('ignores %s', (_, fields) => {
    expect(inboundOf(event(fields))).toBeUndefined();
  });

  it('reads a press of one of Tasuke\'s buttons, in the thread it was pressed in', () => {
    const payload = { type: 'block_actions', user: { id: 'U0ADA' }, trigger_id: 't1', container: { channel_id: 'C0SUPPORT', message_ts: '3.0', thread_ts: '1.0' } };
    expect(inboundOf(interactive({ ...payload, actions: [{ action_id: SlackAction.UNDO_REPLY, value: JSON.stringify({ ticketId: TICKET, messageId: 'm1' }) }] }))).toEqual({
      kind: 'ACTION',
      userId: 'U0ADA',
      triggerId: 't1',
      channelId: 'C0SUPPORT',
      threadTs: '1.0',
      action: SlackAction.UNDO_REPLY,
      value: { ticketId: TICKET, messageId: 'm1' },
    });
    expect(inboundOf(interactive({ ...payload, actions: [{ action_id: 'another_apps_button', value: '{}' }] }))).toBeUndefined();
    expect(inboundOf(interactive({ ...payload, actions: [{ action_id: SlackAction.TAKE_TICKET, value: 'not json' }] }))).toBeUndefined();
  });

  it('reads a submission of one of Tasuke\'s modals: its context, values and the labels chosen', () => {
    const view = {
      callback_id: SlackView.CHANGE_STATUS,
      private_metadata: JSON.stringify({ ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1.0' }),
      state: { values: { status: { status: { type: 'static_select', selected_option: { value: 's1', text: { type: 'plain_text', text: 'Esperando' } } } } } },
    };
    expect(inboundOf(interactive({ type: 'view_submission', user: { id: 'U0ADA' }, view }))).toEqual({
      kind: 'SUBMISSION',
      userId: 'U0ADA',
      view: SlackView.CHANGE_STATUS,
      context: { ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1.0' },
      values: { status: 's1' },
      labels: { status: 'Esperando' },
    });
    expect(inboundOf(interactive({ type: 'view_submission', user: { id: 'U0ADA' }, view: { ...view, private_metadata: 'x' } }))).toBeUndefined();
    expect(inboundOf(interactive({ type: 'view_submission', user: { id: 'U0ADA' }, view: { ...view, callback_id: 'another_apps_modal' } }))).toBeUndefined();
  });

  it('keys an event by its event id and an interaction by its envelope id (ADR-0054 §1)', () => {
    expect(inboxKeyOf(event({}))).toBe('event:Ev1');
    expect(inboxKeyOf(interactive({}))).toBe('envelope:env-2');
    expect(inboxKeyOf({ envelopeId: 'e', type: 'slash_commands', eventId: undefined, payload: {} })).toBeUndefined();
  });
});
