import type { EscalatedTicket, EscalatedTickets } from '../../src/escalations/application/ports/escalated-tickets.js';
import type { EscalationTicketDigest, EscalationTicketDigests } from '../../src/escalations/application/ports/escalation-ticket-digests.js';
import type { EscalationTeam, EscalationTeamDirectory } from '../../src/escalations/application/ports/escalation-team.directory.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from '../../src/escalations/application/ports/level-sla-terms.directory.js';
import type { LevelSlaPriority, LevelSlaTargets } from '../../src/escalations/domain/level-sla.js';
import { BusinessCalendar } from '../../src/shared/kernel/business-calendar.js';
import { hasAtLeast, roleIn } from '../../src/shared/kernel/actor-ref.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import { None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** Tickets set by the test, seen with ticketing's rule (a role in the product and the owner team, or SUPERVISOR and above); triage ones by any agent with a team. Records every sync. */
export class FakeEscalatedTickets implements EscalatedTickets {
  private readonly tickets = new Map<string, EscalatedTicket>();
  readonly opened: Array<{ ticketId: string; windowKey: string; opensWindow: boolean; actor: ActorRef['type'] }> = [];
  readonly closed: Array<{ ticketId: string; closesWindow: boolean; anyResolved: boolean }> = [];

  put(ticket: EscalatedTicket): void {
    this.tickets.set(ticket.id, ticket);
  }

  findFor(actor: ActorRef, ticketId: string): Promise<Option<EscalatedTicket>> {
    const ticket = this.tickets.get(canonicalUuid(ticketId) ?? '');
    if (ticket === undefined || actor.type !== 'AGENT') return Promise.resolve(None);
    if (ticket.productId === null || ticket.ownerTeamId === null) return Promise.resolve(actor.teamIds.length > 0 ? Some(ticket) : None);
    const role = roleIn(actor, ticket.productId);
    const sees = role.isSome() && (hasAtLeast(role.unwrap(), 'SUPERVISOR') || actor.teamIds.includes(ticket.ownerTeamId));
    return Promise.resolve(sees ? Some(ticket) : None);
  }

  escalationOpened(change: { ticketId: string; windowKey: string; opensWindow: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    this.opened.push({ ...change, actor: ctx.actor.type });
    return Promise.resolve(Ok(undefined));
  }

  escalationClosed(change: { ticketId: string; closesWindow: boolean; anyResolved: boolean }): Promise<Result<void, ConcurrencyError>> {
    this.closed.push({ ...change });
    return Promise.resolve(Ok(undefined));
  }
}

/** Teams set by the test. */
export class FakeEscalationTeamDirectory implements EscalationTeamDirectory {
  private readonly teams = new Map<string, EscalationTeam>();

  put(team: EscalationTeam): void {
    this.teams.set(team.id, team);
  }

  find(teamId: string): Promise<Option<EscalationTeam>> {
    const team = this.teams.get(canonicalUuid(teamId) ?? '');
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}

/** What a list shows of each ticket, set by the test. Records each batch it was asked for. */
export class FakeEscalationTicketDigests implements EscalationTicketDigests {
  private readonly digests = new Map<string, EscalationTicketDigest>();
  readonly asked: Array<readonly string[]> = [];

  put(digest: EscalationTicketDigest): void {
    this.digests.set(digest.id, digest);
  }

  digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>> {
    this.asked.push([...ticketIds]);
    return Promise.resolve(new Map(ticketIds.flatMap((id) => { const digest = this.digests.get(id); return digest === undefined ? [] : [[id, digest] as const]; })));
  }
}

/** The SLA of the products, set by the test (`configure`); a product it does not know has none, so its escalations get no level clock. */
export class FakeLevelSlaTermsDirectory implements LevelSlaTermsDirectory {
  private readonly terms = new Map<string, LevelSlaTerms>();

  configure(productId: string, terms: LevelSlaTerms): void {
    this.terms.set(productId, terms);
  }

  termsOf(productId: string): Promise<Option<LevelSlaTerms>> {
    const terms = this.terms.get(productId);
    return Promise.resolve(terms === undefined ? None : Some(terms));
  }
}

const ALL_DAY = [{ start: '00:00', end: '24:00' }];

/** The default level targets of ADR-0058 §8 (take / resolve, business minutes). */
export const DEFAULT_LEVEL_TARGETS: Readonly<Record<LevelSlaPriority, LevelSlaTargets>> = {
  URGENT: { takeMinutes: 30, resolveMinutes: 240 },
  HIGH: { takeMinutes: 120, resolveMinutes: 540 },
  NORMAL: { takeMinutes: 240, resolveMinutes: 1080 },
  LOW: { takeMinutes: 540, resolveMinutes: 2160 },
};

/**
 * Level terms of a product with its SLA on since long before any escalation of a test: every minute of every day counts in UTC (plain arithmetic), and every
 * level of 2 or more has `targets` (the defaults of ADR-0058 §8 unless told otherwise; `byLevel` overrides a level).
 */
export function levelSlaOn(override: Partial<Omit<LevelSlaTerms, 'targetsFor'>> & { targets?: Readonly<Record<LevelSlaPriority, LevelSlaTargets>>; byLevel?: Readonly<Record<number, Readonly<Record<LevelSlaPriority, LevelSlaTargets>>>> } = {}): LevelSlaTerms {
  const { targets = DEFAULT_LEVEL_TARGETS, byLevel = {}, ...rest } = override;
  return {
    enabled: true,
    enabledAt: new Date(0),
    calendar: BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY } }).unwrap(),
    calendarHistory: [],
    targetsFor: (level, priority) => (level < 2 ? undefined : (byLevel[level] ?? targets)[priority]),
    ...rest,
  };
}
