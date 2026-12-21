import type { Clock } from '../../shared/kernel/clock.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import type { EscalationPolicy } from './escalation.policy.js';
import type { EscalationSlaKeeper } from './escalation-sla-keeper.js';
import type { LevelSlaViews } from './level-sla-views.js';
import type { EscalatedTickets } from './ports/escalated-tickets.js';
import type { EscalationNames } from './ports/escalation-names.js';
import type { EscalationQueueReader } from './ports/escalation-queue.reader.js';
import type { EscalationTicketDigests } from './ports/escalation-ticket-digests.js';
import type { EscalationTeamDirectory } from './ports/escalation-team.directory.js';

/** What every escalation use case and query is built from (the module wires one of each). */
export interface EscalationDeps {
  readonly escalations: EscalationRepository;
  readonly queue: EscalationQueueReader;
  readonly tickets: EscalatedTickets;
  /** What a list or a view shows of each ticket of an escalation (its number, subject and priority). */
  readonly ticketDigests: EscalationTicketDigests;
  readonly teams: EscalationTeamDirectory;
  readonly policy: EscalationPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** Runs the level SLA clocks (ADR-0058 §6) in the unit of work of every change of an escalation. */
  readonly levelSla: EscalationSlaKeeper;
  /** The level clocks as they stand when read (ADR-0058 §6). */
  readonly slaViews: LevelSlaViews;
  /** The instant of a request, for the SLA filters (ADR-0161 §8). */
  readonly clock: Clock;
  /** The names of teams and agents, read at the request to sort by them (ADR-0161 §9). */
  readonly names: EscalationNames;
}
