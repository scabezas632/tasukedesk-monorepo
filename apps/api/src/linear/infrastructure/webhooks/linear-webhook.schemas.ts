import { z } from 'zod';
import type { LinearChangeActor, LinearWebhookDelivery, LinearWebhookEvent } from '../../application/linear-webhook-events.js';

/**
 * The wire shapes of Linear's webhooks (linear.app/developers/webhooks; schema.graphql of linear/linear master 2440c73cfd29: `EntityWebhookPayload`,
 * `IssueWebhookPayload`, `CommentWebhookPayload`, `OAuthAppWebhookPayload`). Only the fields Tasuke reads are declared, each strictly typed; anything else
 * Linear sends is dropped by the parse, so it is never stored.
 */

/**
 * A Linear id. Linear's entity ids are UUIDs, but this does not check that they are: it bounds them to 1-64 letters, digits and hyphens (as
 * `linear-connection.ts`), which keeps free text out of the stores and the logs. Nothing downstream may rely on an id being a UUID.
 */
const linearId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const action = z.enum(['create', 'update', 'remove']);

/** The fields every webhook has. `data` and `actor` only on data-change events; `actor` is null when its user or integration was deleted. */
const envelopeSchema = z.object({
  action: z.string().max(64),
  type: z.string().regex(/^[A-Za-z]{1,64}$/),
  organizationId: linearId,
  /** Unix milliseconds when Linear sent the delivery: the replay window is checked on it (it is signed, the `Linear-Timestamp` header is not). */
  webhookTimestamp: z.number(),
  /** When the action took place (signed, the same on Linear's retries of one delivery): only a part of an issue change's key. Text of at most 64 characters, or none. */
  createdAt: z.string().max(64).optional().catch(undefined),
  /**
   * `type` is free text (`"user"` in Linear's docs); only its letters are compared, in any case. Its name, e-mail and URL are never read. A type that is not
   * text of at most 64 characters (`null`, a number) reads as none, so the actor is UNKNOWN and the delivery is still read: the type only classifies the actor.
   */
  actor: z.object({ id: linearId, type: z.string().max(64).optional().catch(undefined) }).nullish(),
  data: z.unknown().optional(),
  /** For an update, the previous values of what changed: only a previous state id is read. */
  updatedFrom: z.unknown().optional(),
});

const issueDataSchema = z.object({
  id: linearId,
  teamId: linearId,
  stateId: linearId,
  state: z.object({ id: linearId, type: z.string().max(64) }).nullish(),
  /** Only a part of the change's key: a value that is not text of at most 64 characters reads as none, and the change is still read. */
  updatedAt: z.string().max(64).nullish().catch(null),
});

/** The previous state of an update that moved it: a Linear id or nothing (`updatedFrom` may say nothing of the state, or `null` for one never set). */
const previousStateSchema = z.object({ stateId: linearId }).transform(({ stateId }) => stateId);

/** The kinds of actor Linear documents, by the letters of their `type` in lower case. */
const ACTOR_KINDS: ReadonlyMap<string, LinearChangeActor['kind']> = new Map([
  ['user', 'USER'],
  ['externaluser', 'EXTERNAL_USER'],
  ['oauthclient', 'APP'],
  ['integration', 'APP'],
]);

function actorOf(actor: z.infer<typeof envelopeSchema>['actor']): LinearChangeActor {
  if (actor === null || actor === undefined) return { kind: 'NONE' };
  const kind = ACTOR_KINDS.get((actor.type ?? '').replace(/[^A-Za-z]/g, '').toLowerCase()) ?? 'UNKNOWN';
  return kind === 'USER' ? { kind, userId: actor.id } : { kind };
}

const commentDataSchema = z.object({
  id: linearId,
  body: z.string(),
  issueId: linearId.nullish(),
  userId: linearId.nullish(),
  /** The author, when a user wrote it. Linear may send it without an e-mail: the comment still counts, its author is then mapped without one (T6). */
  user: z.object({ id: linearId, email: z.string().max(320).nullish() }).nullish(),
});

/** What a parsed delivery is: one Tasuke takes, a valid one of a kind it does not take, or one it cannot read. */
export type LinearWebhookReading =
  | { readonly kind: 'DELIVERY'; readonly webhookTimestamp: number; readonly delivery: LinearWebhookDelivery }
  | { readonly kind: 'UNHANDLED'; readonly webhookTimestamp: number; readonly workspaceId: string; readonly type: string }
  | { readonly kind: 'UNREADABLE' };

/**
 * When a change happened, from signed fields only: the payload's `createdAt` (the same on Linear's retries of one delivery), or `null` without one. Never the
 * delivery's `webhookTimestamp`: it is when Linear SENT the delivery, so a retry carries another one and one change would get two keys (review t9a). Without a
 * moment the key falls back to the states the issue moved between, and a genuine repeat of the same move is then taken for a replay (the documented limit).
 */
function changedAtOf(envelope: z.infer<typeof envelopeSchema>): string | null {
  return envelope.createdAt ?? null;
}

function eventOf(envelope: z.infer<typeof envelopeSchema>): LinearWebhookEvent | undefined {
  const { type } = envelope;
  if (type === 'OAuthApp') return envelope.action === 'revoked' ? { kind: 'APP_REVOKED' } : undefined;
  const changed = action.safeParse(envelope.action);
  if (!changed.success) return undefined;
  if (type === 'Issue') {
    const issue = issueDataSchema.safeParse(envelope.data);
    if (!issue.success) return undefined;
    const { id, teamId, stateId, state, updatedAt } = issue.data;
    const previous = changed.data === 'update' ? previousStateSchema.safeParse(envelope.updatedFrom) : undefined;
    return {
      kind: 'ISSUE',
      action: changed.data,
      issueId: id,
      teamId,
      stateId,
      stateType: state?.type ?? null,
      previousStateId: previous?.success === true ? previous.data : null,
      updatedAt: updatedAt ?? null,
      changedAt: changedAtOf(envelope),
      actor: actorOf(envelope.actor),
    };
  }
  if (type === 'Comment') {
    const comment = commentDataSchema.safeParse(envelope.data);
    if (!comment.success) return undefined;
    const { id, body, issueId, userId, user } = comment.data;
    const author = userId ?? null;
    return { kind: 'COMMENT', action: changed.data, commentId: id, issueId: issueId ?? null, body, userId: author, userEmail: user !== null && user !== undefined && user.id === author ? (user.email ?? null) : null };
  }
  return undefined;
}

/** Reads a delivery whose signature was already verified: `body` is the parsed JSON, `deliveryId` the `Linear-Delivery` id as `linearDeliveryIdSchema` answered it. */
export function linearWebhookDeliveryOf(body: unknown, deliveryId: string): LinearWebhookReading {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success) return { kind: 'UNREADABLE' };
  const envelope = parsed.data;
  const event = eventOf(envelope);
  if (event === undefined) return { kind: 'UNHANDLED', webhookTimestamp: envelope.webhookTimestamp, workspaceId: envelope.organizationId, type: envelope.type };
  return {
    kind: 'DELIVERY',
    webhookTimestamp: envelope.webhookTimestamp,
    delivery: { deliveryId, workspaceId: envelope.organizationId, actorId: envelope.actor?.id ?? null, event },
  };
}

/**
 * `Linear-Delivery`: a UUID v4 (linear.app/developers/webhooks), any letter case, answered in lower case. This is the one place the id is normalised: the
 * inbox lookup, its record, the task's payload and its dedupe key all use the value it answers, so a retry spelled in another case is the same delivery.
 */
export const linearDeliveryIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  .transform((id) => id.toLowerCase());

const storedActorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('USER'), userId: linearId }),
  z.strictObject({ kind: z.literal('EXTERNAL_USER') }),
  z.strictObject({ kind: z.literal('APP') }),
  z.strictObject({ kind: z.literal('NONE') }),
  z.strictObject({ kind: z.literal('UNKNOWN') }),
]);

/**
 * A stored delivery's event (`linear_webhook_deliveries.event`): exactly a `LinearWebhookEvent`, so a corrupt row is refused, never handed on. An issue change
 * stored before the status sync (ADR-0124 §6) has no previous state, update time nor actor: it reads as a change that did not move the state, so nothing is applied
 * and no migration is needed.
 */
export const linearWebhookEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('APP_REVOKED') }),
  z.strictObject({
    kind: z.literal('ISSUE'),
    action,
    issueId: linearId,
    teamId: linearId,
    stateId: linearId,
    stateType: z.string().max(64).nullable(),
    previousStateId: linearId.nullable().default(null),
    updatedAt: z.string().max(64).nullable().default(null),
    /** Stored before the moment of a change was read: none, and the key keeps its earlier form. */
    changedAt: z.string().max(64).nullable().default(null),
    actor: storedActorSchema.default({ kind: 'NONE' }),
  }),
  z.strictObject({
    kind: z.literal('COMMENT'),
    action,
    commentId: linearId,
    issueId: linearId.nullable(),
    body: z.string(),
    userId: linearId.nullable(),
    userEmail: z.string().max(320).nullable(),
  }),
]);
