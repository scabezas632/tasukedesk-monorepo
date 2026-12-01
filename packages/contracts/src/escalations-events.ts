import { z } from 'zod';

const id = z.uuid();
/** A team's level (ADR-0019): an escalation only reaches level 2 or more, the help desk is level 1. */
const level = z.number().int().min(2);
/** The tickets an escalation is linked to (ADR-0055 §8): one in the pilot, several later, never none. */
const ticketIds = z.array(id).min(1).max(100);
/** The two clocks of a leg's level target (ADR-0058 §6): the time to take it and the time to resolve it. */
const levelClock = z.enum(['TAKE', 'RESOLVE']);

/**
 * Payload contract of the escalations events (outbox, ADR-0021, ADR-0055 §8). Strict on purpose: the reason, the summary, the question, the answer, the
 * notes and the resolution are text somebody wrote, so a key that is not listed here makes the outbox mapper refuse the event (golden rules 2 and 7). Events
 * carry ids and what the per-level targets of Phase 4 need (ADR-0019): the team and the level of each leg (opening and redirects), when it is taken, and when
 * it enters and leaves `AWAITING_INFORMATION`; the instant of each fact is the event's `occurredAt`. Never a team name nor anything of the customer.
 */
export const escalationsEventSchemas = {
  /** The help desk opened an escalation to a team: its first leg, which starts without a taker (`PENDING`). */
  'escalations.escalation-opened': z.strictObject({ escalationId: id, productId: id, ticketIds, ownerTeamId: id, teamId: id, level }),
  /** A member of the team of the current leg took it (`PENDING` to `IN_PROGRESS`): the end of the time to take of that leg. */
  'escalations.escalation-taken': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, agentId: id, previousAgentId: id.nullable().optional() }),
  /**
   * ADR-0071 §4: an agent chose who holds the current leg, other than taking it themselves: `agentId` is the new taker, `previousAgentId` the one it had
   * (`null` from `PENDING` or once released). From `PENDING` it is also the end of the time to take of that leg. Who assigned it is the envelope's actor.
   */
  'escalations.escalation-assigned': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, agentId: id, previousAgentId: id.nullable() }),
  /** The team asked the help desk for information (`AWAITING_INFORMATION`): the level clock pauses. `requestId` names the question, never its text. */
  'escalations.information-requested': z.strictObject({ escalationId: id, productId: id, ticketIds, ownerTeamId: id, teamId: id, level, requestId: id }),
  /** The help desk answered the question (`IN_PROGRESS` again, or `PENDING` when it was released meanwhile, ADR-0065): the level clock runs again. */
  'escalations.information-provided': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, requestId: id }),
  /** The escalation moved to another team of the product (ADR-0004): a new leg, without a taker, with the level of that team. `redirectCount` is 1 or 2 (ADR-0055 §3). */
  'escalations.escalation-redirected': z.strictObject({ escalationId: id, productId: id, ticketIds, fromTeamId: id, teamId: id, level, redirectCount: z.number().int().min(1).max(2) }),
  /** The escalation was resolved (terminal), with a resolution note that stays in it. */
  'escalations.escalation-resolved': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level }),
  /** The escalation went back to the help desk (terminal), with a reason that stays in it. */
  'escalations.escalation-returned': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level }),
  /**
   * ADR-0065 §2: the system released the current leg of a deactivated agent (`agentId`, who had it): back to the queue of the team, untaken (`PENDING`, or still
   * `AWAITING_INFORMATION`). Same leg: no redirect. ADR-0071 §9: an agent may release it too: `releasedBy` names them, `null` for the system; absent on the
   * events recorded before it existed (the system's).
   */
  'escalations.escalation-released': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, agentId: id, releasedBy: id.nullable().optional() }),
  /** Somebody added a note to the escalation (ADR-0056 §1): by id, never its text; with the tickets and the team of the current leg, whose threads mirror it. */
  'escalations.note-added': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, noteId: id }),
  /**
   * ADR-0066 §6: the help desk linked a ticket to the open escalation. `windowKey` is the escalation window the ticket joined or opened (an escalation id,
   * ADR-0053 §4); `teamId` the team of the current leg.
   */
  'escalations.ticket-linked': z.strictObject({ escalationId: id, productId: id, ticketId: id, windowKey: id, teamId: id }),
  /** ADR-0066 §5: the help desk unlinked a ticket (never the origin) from the open escalation; `windowKey` is the window the ticket had in it. */
  'escalations.ticket-unlinked': z.strictObject({ escalationId: id, productId: id, ticketId: id, windowKey: id, teamId: id }),
  /**
   * ADR-0058 §6: a clock of the level target of the current leg entered its last quarter (`level-sla-at-risk`) or reached its target (`level-sla-breached`),
   * once per due stretch, when its notice task told whom it tells. With the team of that leg (ADR-0074 §5: whose Home changes); never who was told.
   */
  'escalations.level-sla-at-risk': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, clock: levelClock }),
  'escalations.level-sla-breached': z.strictObject({ escalationId: id, productId: id, ticketIds, teamId: id, level, clock: levelClock }),
} as const;

export type EscalationsEventType = keyof typeof escalationsEventSchemas;
