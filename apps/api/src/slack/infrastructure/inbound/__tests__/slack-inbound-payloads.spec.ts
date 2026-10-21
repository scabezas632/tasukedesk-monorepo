import { describe, expect, it } from 'vitest';
import type { SlackEnvelope } from '../../../application/ports/slack-envelope.js';
import { SlackAction, SlackHomeAction, SlackHomeModal, SlackView } from '../slack-actions.js';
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

  /** ADR-0074 §5: opening the Home tab publishes the agent's inbox, with the hash of the view Slack had. */
  it('reads the opening of the Home tab, with the team and the hash of the view it shows', () => {
    const opened = (event: Record<string, unknown>): SlackEnvelope => ({
      envelopeId: 'env-3',
      type: 'events_api',
      eventId: 'Ev3',
      payload: { type: 'event_callback', team_id: 'T0ACME', event_id: 'Ev3', event: { type: 'app_home_opened', user: 'U0ADA', channel: 'D0HOME', tab: 'home', event_ts: '5.0', ...event } },
    });

    expect(inboundOf(opened({ view: { id: 'V1', hash: '1760.abc', type: 'home' } }))).toEqual({ kind: 'HOME_OPENED', userId: 'U0ADA', teamId: 'T0ACME', hash: '1760.abc' });
    expect(inboundOf(opened({}))).toEqual({ kind: 'HOME_OPENED', userId: 'U0ADA', teamId: 'T0ACME', hash: undefined });
    expect(inboundOf(opened({ tab: 'messages' }))).toBeUndefined();
    expect(inboundOf(opened({ user: undefined }))).toBeUndefined();
    expect(inboxKeyOf(opened({}))).toBe('event:Ev3');
  });

  it('reads a press of one of Tasuke\'s buttons in the Home tab, with the view and its hash', () => {
    const home = (actions: unknown[], view: Record<string, unknown> = { id: 'V1', hash: '1760.abc', type: 'home' }): SlackEnvelope =>
      interactive({ type: 'block_actions', user: { id: 'U0ADA' }, team: { id: 'T0ACME' }, trigger_id: 't2', container: { type: 'view', view_id: 'V1' }, view, actions });

    expect(inboundOf(home([{ action_id: SlackHomeAction.REFRESH, value: '{}' }]))).toEqual({
      kind: 'HOME_ACTION',
      userId: 'U0ADA',
      triggerId: 't2',
      viewId: 'V1',
      hash: '1760.abc',
      action: SlackHomeAction.REFRESH,
      value: {},
    });
    expect(inboundOf(home([{ action_id: SlackHomeAction.REFRESH }]))).toMatchObject({ kind: 'HOME_ACTION', value: {} });
    expect(inboundOf(home([{ action_id: 'another_apps_button', value: '{}' }]))).toBeUndefined();
    expect(inboundOf(home([{ action_id: SlackHomeAction.REFRESH, value: 'not json' }]))).toBeUndefined();
    // A thread's button pressed in the Home tab, or Tasuke's Home button pressed in a modal, is nothing Tasuke posted there.
    expect(inboundOf(home([{ action_id: SlackAction.TAKE_TICKET, value: JSON.stringify({ ticketId: TICKET }) }]))).toBeUndefined();
    expect(inboundOf(home([{ action_id: SlackHomeAction.REFRESH, value: '{}' }], { id: 'V1', hash: 'h', type: 'modal' }))).toBeUndefined();
  });

  it('reads «Take escalation» in the Home tab with the escalation it names, and nothing without one', () => {
    const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
    const take = (value: string | undefined): SlackEnvelope =>
      interactive({
        type: 'block_actions',
        user: { id: 'U0GRACE' },
        trigger_id: 't3',
        container: { type: 'view', view_id: 'V1' },
        view: { id: 'V1', type: 'home' },
        actions: [{ action_id: SlackHomeAction.TAKE_ESCALATION, ...(value === undefined ? {} : { value }) }],
      });

    expect(inboundOf(take(JSON.stringify({ escalationId: ESCALATION, reason: 'not carried' })))).toEqual({
      kind: 'HOME_ACTION',
      userId: 'U0GRACE',
      triggerId: 't3',
      viewId: 'V1',
      hash: undefined,
      action: SlackHomeAction.TAKE_ESCALATION,
      value: { escalationId: ESCALATION },
    });
    expect(inboundOf(take(undefined))).toBeUndefined();
    expect(inboundOf(take('{}'))).toBeUndefined();
    expect(inboundOf(take(JSON.stringify({ escalationId: '' })))).toBeUndefined();
  });

  it('reads «Link to an escalation» and «Unlink» in the Home tab, each with the one id it needs', () => {
    const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
    const press = (action: string, value: Record<string, unknown>): SlackEnvelope =>
      interactive({ type: 'block_actions', user: { id: 'U0ADA' }, trigger_id: 't4', container: { type: 'view', view_id: 'V1' }, view: { id: 'V1', type: 'home' }, actions: [{ action_id: action, value: JSON.stringify(value) }] });

    expect(inboundOf(press(SlackHomeAction.LINK_TICKET, { ticketId: TICKET }))).toMatchObject({ kind: 'HOME_ACTION', action: SlackHomeAction.LINK_TICKET, value: { ticketId: TICKET } });
    expect(inboundOf(press(SlackHomeAction.UNLINK_TICKET, { escalationId: ESCALATION }))).toMatchObject({ kind: 'HOME_ACTION', action: SlackHomeAction.UNLINK_TICKET, value: { escalationId: ESCALATION } });
    expect(inboundOf(press(SlackHomeAction.LINK_TICKET, { escalationId: ESCALATION }))).toBeUndefined();
    expect(inboundOf(press(SlackHomeAction.UNLINK_TICKET, { ticketId: TICKET }))).toBeUndefined();
  });

  it('reads the submission of a Home modal with the ids it keeps and the option chosen, and nothing of another shape', () => {
    const view = (callbackId: string, metadata: unknown) => ({
      callback_id: callbackId,
      private_metadata: JSON.stringify(metadata),
      state: { values: { escalation: { escalation: { type: 'static_select', selected_option: { value: 'e1', text: { type: 'plain_text', text: 'IBU-1 · Tecnología' } } } } } },
    });
    const submitted = (callbackId: string, metadata: unknown): SlackEnvelope => interactive({ type: 'view_submission', user: { id: 'U0ADA' }, trigger_id: 't5', view: view(callbackId, metadata) });

    expect(inboundOf(submitted(SlackHomeModal.LINK_TICKET, { home: true, ticketId: TICKET }))).toEqual({
      kind: 'HOME_SUBMISSION',
      userId: 'U0ADA',
      view: SlackHomeModal.LINK_TICKET,
      context: { home: true, ticketId: TICKET },
      values: { escalation: 'e1' },
    });
    // A Home modal never carries a channel's context, and a thread's modal never a Home's.
    expect(inboundOf(submitted(SlackHomeModal.LINK_TICKET, { ticketId: TICKET, channelId: 'C0SUPPORT' }))).toBeUndefined();
    expect(inboundOf(submitted(SlackView.ESCALATE, { home: true, ticketId: TICKET }))).toBeUndefined();
  });

  it('keys an event by its event id and an interaction by its envelope id (ADR-0054 §1)', () => {
    expect(inboxKeyOf(event({}))).toBe('event:Ev1');
    expect(inboxKeyOf(interactive({}))).toBe('envelope:env-2');
    expect(inboxKeyOf({ envelopeId: 'e', type: 'slash_commands', eventId: undefined, payload: {} })).toBeUndefined();
  });
});
