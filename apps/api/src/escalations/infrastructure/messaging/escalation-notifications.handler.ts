import { createHash } from 'node:crypto';
import { escalationsEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { NotifyAgents, NotificationTrigger } from '../../../notifications/application/notify-agents.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { EscalationTeamDirectory } from '../../application/ports/escalation-team.directory.js';

const OPENED = 'escalations.escalation-opened';
const REDIRECTED = 'escalations.escalation-redirected';
const ASSIGNED = 'escalations.escalation-assigned';
const RELEASED = 'escalations.escalation-released';
const REASON = 'escalation-notifications';

/** ADR-0056 §2: the steps the agent the ticket is assigned to hears of, each as its kind of notice. */
const ASSIGNEE_STEPS = {
  'escalations.information-requested': 'ESCALATION_INFORMATION_REQUESTED',
  'escalations.escalation-resolved': 'ESCALATION_RESOLVED',
  'escalations.escalation-returned': 'ESCALATION_RETURNED',
} as const;
type AssigneeStep = keyof typeof ASSIGNEE_STEPS;
const isAssigneeStep = (type: string): type is AssigneeStep => Object.hasOwn(ASSIGNEE_STEPS, type);

/**
 * SP-17: the personal notices of an escalation. One that reaches a team, opened to it or redirected to it, is told to the ACTIVE members of that team (agents
 * leave every team when they are deactivated or lose their role, so the members are the active ones). ADR-0056 §2: one that asks the help desk for information,
 * is resolved or is returned is told to the agent each linked ticket is assigned to (the ticket says who, when the event is handled; none when it has nobody).
 * ADR-0071: an assignment is told to the new taker and, on a reassignment, to the one it was taken from; a release by a person to the active members of the
 * team of its current leg (the system's release tells nobody, ADR-0065 §2).
 * The actor of the event is never told of their own act (`NotificationPolicy`). One notice per recipient, event and ticket: the inbox of this consumer and the
 * store's key both hold it.
 */
export class EscalationNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-agent-notifications';
  readonly eventTypes = [OPENED, REDIRECTED, ...(Object.keys(ASSIGNEE_STEPS) as AssigneeStep[]), ASSIGNED, RELEASED];

  constructor(
    private readonly notify: NotifyAgents,
    private readonly teams: EscalationTeamDirectory,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const triggers = isAssigneeStep(event.type)
      ? this.assigneeTriggers(event, event.type)
      : event.type === ASSIGNED
        ? this.assignmentTriggers(event)
        : event.type === RELEASED
          ? await this.releaseTriggers(event)
          : await this.teamTriggers(event);
    for (const { ticketId, trigger, many } of triggers) {
      const result = await this.notify.execute({
        actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
        sourceEventId: many ? perTicketKeyOf(event.id, ticketId) : event.id,
        trigger,
      });
      if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
    }
  }

  private async teamTriggers(event: EventEnvelope): Promise<Array<{ ticketId: string; trigger: NotificationTrigger; many: boolean }>> {
    const { ticketIds, teamId } = parse(event, event.type === OPENED ? escalationsEventSchemas[OPENED] : escalationsEventSchemas[REDIRECTED]);
    const team = await this.teams.find(teamId);
    if (team.isNone()) return []; // a team is never deleted: nothing to tell
    return ticketIds.map((ticketId) => ({ ticketId, many: ticketIds.length > 1, trigger: { kind: 'ESCALATION_OPENED', ticketId, activeTeamMemberIds: team.unwrap().memberIds, by: event.actor } }));
  }

  /** ADR-0071 §5: the new holder, and the one it had (none when nobody held it, as from a `PENDING` one nobody was assigned to, or once released); the policy leaves out whoever did it. */
  private assignmentTriggers(event: EventEnvelope): Array<{ ticketId: string; trigger: NotificationTrigger; many: boolean }> {
    const { ticketIds, agentId, previousAgentId } = parse(event, escalationsEventSchemas[ASSIGNED]);
    return ticketIds.flatMap((ticketId) => [
      { ticketId, many: ticketIds.length > 1, trigger: { kind: 'ESCALATION_ASSIGNED' as const, ticketId, assigneeId: agentId, by: event.actor } },
      ...(previousAgentId === null ? [] : [{ ticketId, many: ticketIds.length > 1, trigger: { kind: 'ESCALATION_UNASSIGNED' as const, ticketId, previousAgentId, by: event.actor } }]),
    ]);
  }

  /** ADR-0071 §9: a release by a person reaches the active members of the team; the system's (no `releasedBy`) reaches nobody (ADR-0065 §2). */
  private async releaseTriggers(event: EventEnvelope): Promise<Array<{ ticketId: string; trigger: NotificationTrigger; many: boolean }>> {
    const { ticketIds, teamId, releasedBy } = parse(event, escalationsEventSchemas[RELEASED]);
    if (releasedBy === undefined || releasedBy === null) return [];
    const team = await this.teams.find(teamId);
    if (team.isNone()) return [];
    return ticketIds.map((ticketId) => ({ ticketId, many: ticketIds.length > 1, trigger: { kind: 'ESCALATION_RELEASED', ticketId, activeTeamMemberIds: team.unwrap().memberIds, by: event.actor } }));
  }

  private assigneeTriggers(event: EventEnvelope, type: AssigneeStep): Array<{ ticketId: string; trigger: NotificationTrigger; many: boolean }> {
    const { ticketIds } = parse(event, escalationsEventSchemas[type]);
    return ticketIds.map((ticketId) => ({ ticketId, many: ticketIds.length > 1, trigger: { kind: ASSIGNEE_STEPS[type], ticketId, by: event.actor } }));
  }
}

function parse<S extends z.ZodType<{ ticketIds: string[] }>>(event: EventEnvelope, schema: S): z.infer<S> {
  const parsed = schema.safeParse(event.payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  return parsed.data;
}

/**
 * The store keeps one notice per recipient and source key, so an escalation that groups several tickets needs a key per ticket: a UUID derived from the event
 * and the ticket (version 8, RFC 9562), the same on every delivery of the event. An escalation of one ticket keeps the event's id.
 */
export function perTicketKeyOf(eventId: string, ticketId: string): string {
  const bytes = createHash('sha256').update(`${eventId.toLowerCase()}:${ticketId.toLowerCase()}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
