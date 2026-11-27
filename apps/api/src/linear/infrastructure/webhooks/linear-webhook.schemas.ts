import { z } from 'zod';
import type { LinearWebhookDelivery, LinearWebhookEvent } from '../../application/linear-webhook-events.js';

/**
 * The wire shapes of Linear's webhooks (linear.app/developers/webhooks; schema.graphql of linear/linear master 2440c73cfd29: `EntityWebhookPayload`,
 * `IssueWebhookPayload`, `CommentWebhookPayload`, `OAuthAppWebhookPayload`). Only the fields Tasuke reads are declared, each strictly typed; anything else
 * Linear sends is dropped by the parse, so it is never stored.
 */

/** Linear ids are UUIDs; a bound that refuses anything else keeps text out of the stores and the logs (as `linear-connection.ts`). */
const linearId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const action = z.enum(['create', 'update', 'remove']);

/** The fields every webhook has. `data` and `actor` only on data-change events; `actor` is null when its user or integration was deleted. */
const envelopeSchema = z.object({
  action: z.string().max(64),
  type: z.string().regex(/^[A-Za-z]{1,64}$/),
  organizationId: linearId,
  /** Unix milliseconds when Linear sent the delivery: the replay window is checked on it (it is signed, the `Linear-Timestamp` header is not). */
  webhookTimestamp: z.number(),
  actor: z.object({ id: linearId }).nullish(),
  data: z.unknown().optional(),
});

const issueDataSchema = z.object({
  id: linearId,
  teamId: linearId,
  stateId: linearId,
  state: z.object({ id: linearId, type: z.string().max(64) }).nullish(),
});

const commentDataSchema = z.object({
  id: linearId,
  body: z.string(),
  issueId: linearId.nullish(),
  userId: linearId.nullish(),
  user: z.object({ id: linearId, email: z.string().max(320) }).nullish(),
});

/** What a parsed delivery is: one Tasuke takes, a valid one of a kind it does not take, or one it cannot read. */
export type LinearWebhookReading =
  | { readonly kind: 'DELIVERY'; readonly webhookTimestamp: number; readonly delivery: LinearWebhookDelivery }
  | { readonly kind: 'UNHANDLED'; readonly webhookTimestamp: number; readonly workspaceId: string; readonly type: string }
  | { readonly kind: 'UNREADABLE' };

function eventOf(envelope: z.infer<typeof envelopeSchema>): LinearWebhookEvent | undefined {
  const { type } = envelope;
  if (type === 'OAuthApp') return envelope.action === 'revoked' ? { kind: 'APP_REVOKED' } : undefined;
  const changed = action.safeParse(envelope.action);
  if (!changed.success) return undefined;
  if (type === 'Issue') {
    const issue = issueDataSchema.safeParse(envelope.data);
    if (!issue.success) return undefined;
    const { id, teamId, stateId, state } = issue.data;
    return { kind: 'ISSUE', action: changed.data, issueId: id, teamId, stateId, stateType: state?.type ?? null };
  }
  if (type === 'Comment') {
    const comment = commentDataSchema.safeParse(envelope.data);
    if (!comment.success) return undefined;
    const { id, body, issueId, userId, user } = comment.data;
    const author = userId ?? null;
    return { kind: 'COMMENT', action: changed.data, commentId: id, issueId: issueId ?? null, body, userId: author, userEmail: user !== null && user !== undefined && user.id === author ? user.email : null };
  }
  return undefined;
}

/** Reads a delivery whose signature was already verified: `body` is the parsed JSON, `deliveryId` the `Linear-Delivery` header (checked by the caller). */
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

/** `Linear-Delivery`: a UUID v4 (linear.app/developers/webhooks), any letter case. */
export const linearDeliveryIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

/** A stored delivery's event (`linear_webhook_deliveries.event`): exactly a `LinearWebhookEvent`, so a corrupt row is refused, never handed on. */
export const linearWebhookEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('APP_REVOKED') }),
  z.strictObject({ kind: z.literal('ISSUE'), action, issueId: linearId, teamId: linearId, stateId: linearId, stateType: z.string().max(64).nullable() }),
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
