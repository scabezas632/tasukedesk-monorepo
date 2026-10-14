import { createHash } from 'node:crypto';
import { escalationsEventSchemas } from '@tasuke/contracts';
import type { NotifyAgents } from '../../../notifications/application/notify-agents.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { EscalationTeamDirectory } from '../../application/ports/escalation-team.directory.js';

const OPENED = 'escalations.escalation-opened';
const REDIRECTED = 'escalations.escalation-redirected';
const REASON = 'escalation-notifications';

/**
 * SP-17: the personal notices of an escalation that reaches a team, opened to it or redirected to it. It reads the ACTIVE members of that team (agents leave
 * every team when they are deactivated or lose their role, so the members are the active ones) and hands them to `NotifyAgents` with the actor of the event, who
 * is never told of their own act (`NotificationPolicy`). One notice per recipient, event and ticket: the inbox of this consumer and the store's key both hold it.
 */
export class EscalationNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-agent-notifications';
  readonly eventTypes = [OPENED, REDIRECTED] as const;

  constructor(
    private readonly notify: NotifyAgents,
    private readonly teams: EscalationTeamDirectory,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = (event.type === OPENED ? escalationsEventSchemas[OPENED] : escalationsEventSchemas[REDIRECTED]).safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const team = await this.teams.find(parsed.data.teamId);
    if (team.isNone()) return; // a team is never deleted: nothing to tell
    const { ticketIds } = parsed.data;
    for (const ticketId of ticketIds) {
      const result = await this.notify.execute({
        actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
        sourceEventId: ticketIds.length === 1 ? event.id : perTicketKeyOf(event.id, ticketId),
        trigger: { kind: 'ESCALATION_OPENED', ticketId, activeTeamMemberIds: team.unwrap().memberIds, by: event.actor },
      });
      if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
    }
  }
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
