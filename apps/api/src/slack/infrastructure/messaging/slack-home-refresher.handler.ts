import { escalationsEventSchemas, identityEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { SLACK_HOME_VIEW_RETENTION_MS } from '../../application/ports/slack-home.js';
import type { HomeAudience, SlackHomeViewers } from '../../application/ports/slack-home.js';
import { SLACK_HOME_REFRESH_DELAY_MS, slackHomeRefreshKeyOf, slackHomeRefreshOf } from '../../application/slack-home-refresh.js';

/** A change of the ticket's assignment: who has it now and who had it (the event names both). */
const ASSIGNMENT_EVENTS = ['ticketing.ticket-assigned', 'ticketing.ticket-unassigned'] as const;
/** A change of the ticket's state or of its SLA: its assignee's Home (read now). */
const TICKET_EVENTS = [
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-discarded',
  'ticketing.ticket-restored',
  'ticketing.ticket-triaged',
  'ticketing.sla-at-risk',
  'ticketing.sla-breached',
] as const;
/** A step of an escalation: the members of the team of its current leg (and of the one before a redirection), the agents it names and the tickets' assignees. */
const ESCALATION_EVENTS = [
  'escalations.escalation-opened',
  'escalations.escalation-taken',
  'escalations.escalation-assigned',
  'escalations.escalation-released',
  'escalations.information-requested',
  'escalations.information-provided',
  'escalations.escalation-redirected',
  'escalations.escalation-resolved',
  'escalations.escalation-returned',
  // ADR-0058 §6: a level target of the current leg at risk or breached.
  'escalations.level-sla-at-risk',
  'escalations.level-sla-breached',
] as const;
/** ADR-0066: a ticket linked to or unlinked from an escalation: its assignee and the members of the escalation's team. */
const LINK_EVENTS = ['escalations.ticket-linked', 'escalations.ticket-unlinked'] as const;
const AGENT_DEACTIVATED = 'identity.agent-deactivated';

type TicketingType = (typeof ASSIGNMENT_EVENTS)[number] | (typeof TICKET_EVENTS)[number];
type EscalationsType = (typeof ESCALATION_EVENTS)[number] | (typeof LINK_EVENTS)[number];
const has = <T extends string>(list: readonly T[], type: string): type is T => (list as readonly string[]).includes(type);

function parse<S extends z.ZodType>(type: string, schema: S, payload: unknown): z.infer<S> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  return parsed.data;
}

export interface SlackHomeRefresherDeps {
  readonly scheduler: Scheduler;
  /** ADR-0037: whether the installation has a Slack app connected; without one nothing is scheduled. */
  readonly connected: () => boolean;
  readonly audience: HomeAudience;
  readonly viewers: Pick<SlackHomeViewers, 'slackUsersOf'>;
  readonly clock: Clock;
}

/**
 * ADR-0074 §5: the facts that change someone's Home, read from the outbox once they happened. Each one finds whom it changed (from the ids it carries and
 * the current assignee of a ticket and members of a team) and schedules, for each of them who opened the Home in the last 14 days, the republication of
 * their Home 15 seconds later: one pending per Slack user, so a burst gives one publication, read when it runs and never with anything of the fact. An
 * agent deactivated gets the fixed view at once (ADR-0074 §4). Scheduled inside this consumer's inbox transaction, so a redelivered fact schedules nothing
 * more. Without a Slack app nothing is scheduled (ADR-0037).
 */
export class SlackHomeRefresher implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'slack-home';
  readonly eventTypes = [...ASSIGNMENT_EVENTS, ...TICKET_EVENTS, ...ESCALATION_EVENTS, ...LINK_EVENTS, AGENT_DEACTIVATED];

  constructor(private readonly deps: SlackHomeRefresherDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!this.deps.connected()) return;
    if (event.type === AGENT_DEACTIVATED) return this.deactivated(parse(event.type, identityEventSchemas[AGENT_DEACTIVATED], event.payload).agentId);
    const agentIds = await this.agentsOf(event);
    const now = this.deps.clock.now();
    const slackUsers = await this.deps.viewers.slackUsersOf([...agentIds], new Date(now.getTime() - SLACK_HOME_VIEW_RETENTION_MS));
    const runAt = new Date(now.getTime() + SLACK_HOME_REFRESH_DELAY_MS);
    for (const slackUserId of slackUsers) await this.deps.scheduler.schedule(slackHomeRefreshOf(slackUserId, runAt));
  }

  /** ADR-0074 §4: the fixed view now, without waiting for a republication already pending (nor for the directory's cache: the task reads the agent now). */
  private async deactivated(agentId: string): Promise<void> {
    const now = this.deps.clock.now();
    for (const slackUserId of await this.deps.viewers.slackUsersOf([agentId], new Date(now.getTime() - SLACK_HOME_VIEW_RETENTION_MS))) {
      await this.deps.scheduler.cancelByKey(slackHomeRefreshKeyOf(slackUserId));
      await this.deps.scheduler.schedule(slackHomeRefreshOf(slackUserId, now));
    }
  }

  private async agentsOf(event: EventEnvelope): Promise<Set<string>> {
    const { type, payload } = event;
    if (has(ASSIGNMENT_EVENTS, type) || has(TICKET_EVENTS, type)) return this.ofTicketing(type, payload);
    if (has(ESCALATION_EVENTS, type) || has(LINK_EVENTS, type)) return this.ofEscalations(type, payload);
    throw new PermanentHandlerError(`${type} is not a fact the Slack Home follows`, 'UNSUPPORTED_EVENT');
  }

  private async ofTicketing(type: TicketingType, payload: unknown): Promise<Set<string>> {
    const fact = parse(type, ticketingEventSchemas[type] as z.ZodType, payload) as { ticketId: string; from?: unknown; to?: unknown };
    if (type === 'ticketing.ticket-assigned' || type === 'ticketing.ticket-unassigned') {
      // Who has it now and who had it: the event names both.
      return new Set([fact.to, fact.from].filter((agentId): agentId is string => typeof agentId === 'string'));
    }
    return this.assigneesOf([fact.ticketId]);
  }

  private async ofEscalations(type: EscalationsType, payload: unknown): Promise<Set<string>> {
    const fact = parse(type, escalationsEventSchemas[type] as z.ZodType, payload) as {
      teamId: string;
      fromTeamId?: string;
      ticketIds?: string[];
      ticketId?: string;
      agentId?: string;
      previousAgentId?: string | null;
    };
    const agentIds = await this.assigneesOf(fact.ticketIds ?? (fact.ticketId === undefined ? [] : [fact.ticketId]));
    for (const teamId of [fact.teamId, fact.fromTeamId]) {
      if (teamId !== undefined) for (const member of await this.deps.audience.membersOf(teamId)) agentIds.add(member);
    }
    // The taker, the assignee and the one it was taken from, also when they are no longer members of the team.
    for (const agentId of [fact.agentId, fact.previousAgentId]) if (typeof agentId === 'string') agentIds.add(agentId);
    return agentIds;
  }

  private async assigneesOf(ticketIds: readonly string[]): Promise<Set<string>> {
    const agentIds = new Set<string>();
    for (const ticketId of ticketIds) {
      const assignee = await this.deps.audience.assigneeOf(ticketId);
      if (assignee !== null) agentIds.add(assignee);
    }
    return agentIds;
  }
}
