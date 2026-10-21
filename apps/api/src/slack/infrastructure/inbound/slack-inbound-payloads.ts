import { z } from 'zod';
import type { SlackEnvelope } from '../../application/ports/slack-envelope.js';
import { actionValueSchema, homeActionValueSchemaOf, homeViewContextSchema, isSlackAction, isSlackHomeAction, isSlackHomeModal, isSlackView, viewContextSchema } from './slack-actions.js';
import type { ActionValue, HomeActionValue, HomeViewContext, SlackAction, SlackHomeAction, SlackHomeModal, SlackView, ViewContext } from './slack-actions.js';

/**
 * What SP-19 understands of an envelope (ADR-0054 §1), parsed at the boundary: a message in a thread (Events API), a press of one of Tasuke's buttons, the
 * submission of one of Tasuke's modals, the opening of the Home tab, a press of one of its buttons and the submission of one of its modals (ADR-0074 §3, §5). Anything else (another event, a subtype, a button or a modal of another app, a payload that breaks the shape) is
 * `undefined`: acknowledged and dropped. The texts people wrote travel inside but are never logged.
 */
export type InboundEnvelope =
  | {
      readonly kind: 'THREAD_MESSAGE';
      readonly userId: string;
      readonly channelId: string;
      /** The parent of the thread: what finds the ticket. */
      readonly threadTs: string;
      readonly text: string;
      /** How many files it carried: they are not imported (ADR-0054 §2: no `files:read`). */
      readonly files: number;
    }
  | {
      readonly kind: 'ACTION';
      readonly userId: string;
      readonly triggerId: string;
      readonly channelId: string;
      /** The thread the button was pressed in: the parent itself, or the thread of an ephemeral message. */
      readonly threadTs: string;
      readonly action: SlackAction;
      readonly value: ActionValue;
    }
  | {
      /** ADR-0074 §5: the agent opened the app's Home tab (the Messages tab is off and ignored). */
      readonly kind: 'HOME_OPENED';
      readonly userId: string;
      readonly teamId: string | undefined;
      /** The hash of the view Slack shows now, if any: publishing with it loses to a publication made meanwhile. */
      readonly hash: string | undefined;
    }
  | {
      /** A press of one of Tasuke's buttons in the Home tab: no channel, no thread, only the agent's own view. */
      readonly kind: 'HOME_ACTION';
      readonly userId: string;
      readonly triggerId: string;
      readonly viewId: string;
      readonly hash: string | undefined;
      readonly action: SlackHomeAction;
      readonly value: HomeActionValue;
    }
  | {
      /** ADR-0074 §3: the submission of a modal opened from the Home tab: no channel, only the ids it keeps and what was chosen. */
      readonly kind: 'HOME_SUBMISSION';
      readonly userId: string;
      readonly view: SlackHomeModal;
      readonly context: HomeViewContext;
      /** `block_id` → the option chosen in it. */
      readonly values: Readonly<Record<string, string | undefined>>;
    }
  | {
      readonly kind: 'SUBMISSION';
      readonly userId: string;
      readonly view: SlackView;
      readonly context: ViewContext & Readonly<Record<string, unknown>>;
      /** `block_id` → the value typed (`value`) or chosen (`selected_option.value`) in it. */
      readonly values: Readonly<Record<string, string | undefined>>;
      /** `block_id` → the text of the option chosen in it (a status's name, for the preview). */
      readonly labels: Readonly<Record<string, string | undefined>>;
    };

const id = z.string().min(1).max(255);

/**
 * A human message in a thread. Messages with a subtype are not (an edit, a deletion, a bot's post, a join...), except `file_share` and
 * `thread_broadcast`, which are what a person wrote. Docs/06: edits and deletions after the fact never change what Tasuke stored.
 */
const messageEventSchema = z.object({
  type: z.literal('event_callback'),
  event: z.object({
    type: z.literal('message'),
    subtype: z.enum(['file_share', 'thread_broadcast']).optional(),
    bot_id: z.undefined().optional(),
    user: id,
    channel: id,
    ts: id,
    thread_ts: id,
    text: z.string().max(40_000).default(''),
    files: z.array(z.unknown()).max(100).optional(),
  }),
});

/** ADR-0074 §5: the Home tab was opened. The view is absent the first time the agent opens it. */
const homeOpenedSchema = z.object({
  type: z.literal('event_callback'),
  team_id: id.optional(),
  event: z.object({
    type: z.literal('app_home_opened'),
    user: id,
    tab: z.literal('home'),
    view: z.object({ hash: id.optional() }).optional(),
  }),
});

/** A press in the Home tab: the container is the view, never a channel. */
const homeActionsSchema = z.object({
  type: z.literal('block_actions'),
  user: z.object({ id }),
  trigger_id: id,
  container: z.object({ type: z.literal('view'), view_id: id }),
  view: z.object({ type: z.literal('home'), hash: id.optional() }),
  actions: z.array(z.object({ action_id: id, value: z.string().max(2000).optional() })).min(1),
});

const blockActionsSchema = z.object({
  type: z.literal('block_actions'),
  user: z.object({ id }),
  trigger_id: id,
  container: z.object({ channel_id: id, message_ts: id, thread_ts: id.optional() }),
  actions: z.array(z.object({ action_id: id, value: z.string().max(2000).optional() })).min(1),
});

const stateValueSchema = z.object({
  value: z.string().nullable().optional(),
  selected_option: z.object({ value: z.string(), text: z.object({ text: z.string() }).optional() }).nullable().optional(),
});

const viewSubmissionSchema = z.object({
  type: z.literal('view_submission'),
  user: z.object({ id }),
  view: z.object({
    callback_id: z.string(),
    private_metadata: z.string().max(3000),
    state: z.object({ values: z.record(z.string(), z.record(z.string(), stateValueSchema)) }),
  }),
});

const json = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

function threadMessageOf(payload: unknown): InboundEnvelope | undefined {
  const parsed = messageEventSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const event = parsed.data.event;
  if (event.thread_ts === event.ts) return undefined; // the parent of a thread, not a message in it
  return { kind: 'THREAD_MESSAGE', userId: event.user, channelId: event.channel, threadTs: event.thread_ts, text: event.text, files: event.files?.length ?? 0 };
}

function eventOf(payload: unknown): InboundEnvelope | undefined {
  const type = (payload as { event?: { type?: unknown } } | null)?.event?.type;
  return type === 'app_home_opened' ? homeOpenedOf(payload) : threadMessageOf(payload);
}

function homeOpenedOf(payload: unknown): InboundEnvelope | undefined {
  const parsed = homeOpenedSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  return { kind: 'HOME_OPENED', userId: parsed.data.event.user, teamId: parsed.data.team_id, hash: parsed.data.event.view?.hash };
}

function homeActionOf(payload: unknown): InboundEnvelope | undefined {
  const parsed = homeActionsSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const [pressed] = parsed.data.actions;
  if (pressed === undefined || !isSlackHomeAction(pressed.action_id)) return undefined;
  const value = homeActionValueSchemaOf(pressed.action_id).safeParse(pressed.value === undefined ? {} : json(pressed.value));
  if (!value.success) return undefined;
  return {
    kind: 'HOME_ACTION',
    userId: parsed.data.user.id,
    triggerId: parsed.data.trigger_id,
    viewId: parsed.data.container.view_id,
    hash: parsed.data.view.hash,
    action: pressed.action_id,
    value: value.data,
  };
}

function actionOf(payload: unknown): InboundEnvelope | undefined {
  if ((payload as { container?: { type?: unknown } } | null)?.container?.type === 'view') return homeActionOf(payload);
  const parsed = blockActionsSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const [pressed] = parsed.data.actions;
  if (pressed === undefined || !isSlackAction(pressed.action_id) || pressed.value === undefined) return undefined;
  const value = actionValueSchema.safeParse(json(pressed.value));
  if (!value.success) return undefined;
  const { container } = parsed.data;
  return {
    kind: 'ACTION',
    userId: parsed.data.user.id,
    triggerId: parsed.data.trigger_id,
    channelId: container.channel_id,
    threadTs: container.thread_ts ?? container.message_ts,
    action: pressed.action_id,
    value: value.data,
  };
}

function submissionOf(payload: unknown): InboundEnvelope | undefined {
  const parsed = viewSubmissionSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const { callback_id: callbackId, private_metadata: metadata, state } = parsed.data.view;
  const values: Record<string, string | undefined> = {};
  const labels: Record<string, string | undefined> = {};
  for (const [blockId, actions] of Object.entries(state.values)) {
    const [first] = Object.values(actions);
    values[blockId] = first?.selected_option?.value ?? first?.value ?? undefined;
    labels[blockId] = first?.selected_option?.text?.text;
  }
  if (isSlackHomeModal(callbackId)) {
    const context = homeViewContextSchema.safeParse(json(metadata));
    return context.success ? { kind: 'HOME_SUBMISSION', userId: parsed.data.user.id, view: callbackId, context: context.data, values } : undefined;
  }
  if (!isSlackView(callbackId)) return undefined;
  const context = viewContextSchema.loose().safeParse(json(metadata));
  if (!context.success) return undefined;
  return { kind: 'SUBMISSION', userId: parsed.data.user.id, view: callbackId, context: context.data, values, labels };
}

/** The envelope as SP-19 understands it, or `undefined` for anything it does not act on. */
export function inboundOf(envelope: SlackEnvelope): InboundEnvelope | undefined {
  if (envelope.type === 'events_api') return eventOf(envelope.payload);
  if (envelope.type !== 'interactive') return undefined;
  const type = (envelope.payload as { type?: unknown } | null)?.type;
  if (type === 'block_actions') return actionOf(envelope.payload);
  if (type === 'view_submission') return submissionOf(envelope.payload);
  return undefined;
}

/**
 * The inbox key of an envelope (ADR-0054 §1): the event id for an Events API event (a retry of Slack carries a new envelope id), the envelope id for an
 * interaction. `undefined` for an envelope Tasuke does not act on: nothing to deduplicate.
 */
export function inboxKeyOf(envelope: SlackEnvelope): string | undefined {
  if (envelope.type === 'events_api') return envelope.eventId === undefined ? undefined : `event:${envelope.eventId}`;
  if (envelope.type === 'interactive') return `envelope:${envelope.envelopeId}`;
  return undefined;
}
