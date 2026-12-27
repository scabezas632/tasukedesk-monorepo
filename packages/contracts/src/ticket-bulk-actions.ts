import { z } from 'zod';
import { changeTicketPriorityRequestSchema, discardTicketRequestSchema, ticketTransitionSchema } from './tickets.js';

const id = z.uuid();
/** The values of a single change, so the two routes cannot drift apart: the fixed priorities, the status categories and the discard reasons. */
const priority = changeTicketPriorityRequestSchema.shape.priority;
const statusCategory = ticketTransitionSchema.shape.statusCategory;
const discardReason = discardTicketRequestSchema.shape.reason;
/** An error code of the API, as a Problem Details `code` carries it. */
const code = z.string().regex(/^[A-Z][A-Z0-9_]*$/).max(100);

/** ADR-0084 §2: a bulk action takes at most this many tickets. */
export const MAX_BULK_ACTION_TICKETS = 100;

/**
 * ADR-0084 §1: the ONE thing done to every selected ticket, each with the value of its single change. `SET_STATUS_CATEGORY` names a category, not a status:
 * each ticket moves to the status of that category its own workflow reaches (§3). `RELATE` relates every other selected ticket with `mainTicketId`, one of them.
 * `LINK_BULLETIN` (ADR-0173 §5) links them all to one bulletin of Shirase, and is the only one that takes tickets of several products.
 */
export const ticketBulkActionSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('ASSIGN'), agentId: id.nullable() }),
    z.strictObject({ type: z.literal('SET_PRIORITY'), priority }),
    z.strictObject({ type: z.literal('SET_TOPIC'), topicId: id }),
    z.strictObject({ type: z.literal('SET_STATUS_CATEGORY'), category: statusCategory }),
    z.strictObject({ type: z.literal('RELATE'), mainTicketId: id }),
    z.strictObject({ type: z.literal('DISCARD'), reason: discardReason }),
    z.strictObject({ type: z.literal('RESTORE') }),
    z.strictObject({ type: z.literal('LINK_BULLETIN'), bulletinId: id }),
  ])
  .meta({ id: 'TicketBulkAction' });
export type TicketBulkAction = z.infer<typeof ticketBulkActionSchema>;

/** UUID text is case insensitive: the same id in another case is the same ticket. */
const keyOf = (ticketId: string): string => ticketId.toLowerCase();

/**
 * `POST /v1/ticket-bulk-actions` (ADR-0084 §8): the tickets the agent selected (1 to 100, each once) and the action. STRICT. The whole request is refused
 * (422) for what does not depend on each ticket; the rest is answered ticket by ticket.
 */
export const ticketBulkActionRequestSchema = z
  .strictObject({ ticketIds: z.array(id).min(1).max(MAX_BULK_ACTION_TICKETS), action: ticketBulkActionSchema })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.ticketIds.forEach((ticketId, index) => {
      if (seen.has(keyOf(ticketId))) ctx.addIssue({ code: 'custom', path: ['ticketIds', index], message: 'validation.duplicate' });
      seen.add(keyOf(ticketId));
    });
    if (value.action.type === 'RELATE' && !seen.has(keyOf(value.action.mainTicketId))) ctx.addIssue({ code: 'custom', path: ['action', 'mainTicketId'], message: 'validation.not_selected' });
  })
  .meta({ id: 'TicketBulkActionRequest' });
export type TicketBulkActionRequest = z.infer<typeof ticketBulkActionRequestSchema>;

/**
 * What became of one ticket (ADR-0084 §4): `CHANGED`, `UNCHANGED` (it already had that value: nothing was written) or `REFUSED`, with the `code` (and the
 * `reason`, when there is one) the problem of its single change would carry: `TICKET_NOT_FOUND` for a ticket the agent does not see or that does not exist,
 * `NO_TRANSITION_TO_CATEGORY` or `SEVERAL_TRANSITIONS_TO_CATEGORY` when its workflow does not reach the category by exactly one edge, `INTERNAL_ERROR` when its
 * change failed unexpectedly (it changed nothing; the others went on). A discard of a discarded ticket and a restore of one that is not discarded are `UNCHANGED`.
 */
export const ticketBulkActionResultSchema = z
  .object({ ticketId: id, outcome: z.enum(['CHANGED', 'UNCHANGED', 'REFUSED']), code: code.optional(), reason: code.optional() })
  .meta({ id: 'TicketBulkActionResult' });
export type TicketBulkActionResult = z.infer<typeof ticketBulkActionResultSchema>;

/** What `POST /v1/ticket-bulk-actions` answers: one result per ticket, in the order of `ticketIds`. */
export const ticketBulkActionResultsSchema = z.object({ results: z.array(ticketBulkActionResultSchema) }).meta({ id: 'TicketBulkActionResults' });
export type TicketBulkActionResults = z.infer<typeof ticketBulkActionResultsSchema>;
