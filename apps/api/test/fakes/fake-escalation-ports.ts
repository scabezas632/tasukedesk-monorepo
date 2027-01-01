import type { EscalatedTicket, EscalatedTickets } from '../../src/escalations/application/ports/escalated-tickets.js';
import type { EscalationRelatedLinks } from '../../src/escalations/application/escalate-ticket.js';
import type { RelatedTicketsReader } from '../../src/escalations/application/ports/related-tickets.reader.js';
import type { EscalationTicketDigest, EscalationTicketDigests, EscalationTicketSlaFacts, EscalationTicketCustomer } from '../../src/escalations/application/ports/escalation-ticket-digests.js';
import type { EscalationAgentAccess } from '../../src/escalations/application/ports/escalation-agent-access.js';
import type { EscalationTeam, EscalationTeamDirectory } from '../../src/escalations/application/ports/escalation-team.directory.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from '../../src/escalations/application/ports/level-sla-terms.directory.js';
import type { LevelSlaPriority, LevelSlaTargets } from '../../src/escalations/domain/level-sla.js';
import { BusinessCalendar } from '../../src/shared/kernel/business-calendar.js';
import { hasAtLeast, roleIn } from '../../src/shared/kernel/actor-ref.js';
import type { ActorRef, ProductRole } from '../../src/shared/kernel/actor-ref.js';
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

  isFrozen(ticketId: string): Promise<boolean> {
    return Promise.resolve(this.tickets.get(ticketId)?.frozen === true);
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

/** The role each agent holds in each product now, set by the test; `None` for any other (a deactivated agent holds none). */
export class FakeEscalationAgentAccess implements EscalationAgentAccess {
  private readonly roles = new Map<string, ProductRole>();

  grant(agentId: string, productId: string, role: ProductRole = 'AGENT'): void {
    this.roles.set(`${agentId}:${productId}`, role);
  }

  revoke(agentId: string, productId: string): void {
    this.roles.delete(`${agentId}:${productId}`);
  }

  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    const role = this.roles.get(`${agentId}:${productId}`);
    return Promise.resolve(role === undefined ? None : Some(role));
  }
}

/** What a list shows of each ticket, set by the test. Records each batch it was asked for. */
export class FakeEscalationTicketDigests implements EscalationTicketDigests {
  private readonly digests = new Map<string, EscalationTicketDigest>();
  private readonly companies = new Map<string, string | null>();
  readonly asked: Array<readonly string[]> = [];

  put(digest: EscalationTicketDigest): void {
    this.digests.set(digest.id, digest);
  }

  /** ADR-0060: the company in the contact snapshot of a ticket (none unless set). */
  setCompany(ticketId: string, companyId: string | null): void {
    this.companies.set(ticketId, companyId);
  }

  private readonly customers = new Map<string, EscalationTicketCustomer>();

  /** R3 review: the contact and the company of a ticket (none unless set). */
  setCustomer(ticketId: string, customer: EscalationTicketCustomer): void {
    this.customers.set(ticketId, customer);
  }

  customerOf(ticketId: string): Promise<EscalationTicketCustomer | undefined> {
    return Promise.resolve(this.customers.get(ticketId));
  }

  slaFactsOf(ticketId: string): Promise<EscalationTicketSlaFacts | undefined> {
    const digest = this.digests.get(ticketId);
    return Promise.resolve(digest === undefined ? undefined : { priority: digest.priority, companyId: this.companies.get(ticketId) ?? null });
  }

  /** Built on `slaFactsOf`, so a test that breaks that read breaks this one too. */
  async slaFactsOfMany(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketSlaFacts>> {
    const facts = await Promise.all(ticketIds.map(async (id) => [id, await this.slaFactsOf(id)] as const));
    return new Map(facts.flatMap(([id, found]) => (found === undefined ? [] : [[id, found] as const])));
  }

  digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>> {
    this.asked.push([...ticketIds]);
    return Promise.resolve(new Map(ticketIds.flatMap((id) => { const digest = this.digests.get(id); return digest === undefined ? [] : [[id, digest] as const]; })));
  }
}

/** The SLA of the products, set by the test (`configure`); a product it does not know has none, so its escalations get no level clock. */
export class FakeLevelSlaTermsDirectory implements LevelSlaTermsDirectory {
  private readonly terms = new Map<string, LevelSlaTerms>();
  private readonly byCompany = new Map<string, LevelSlaTerms>();
  private readonly names = new Map<string, ReadonlyMap<string, string>>();

  /** ADR-0060 §8.6: the live policies of the product by id and name (none unless set: every kept id reads as deleted). */
  namePolicies(productId: string, names: Readonly<Record<string, string>>): void {
    this.names.set(productId, new Map(Object.entries(names)));
  }

  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(this.names.get(productId) ?? new Map<string, string>());
  }

  /** The SLA of the product with its default policy: what an escalation of a ticket without company, or of a company without assignment, gets (ADR-0060 §3). */
  configure(productId: string, terms: LevelSlaTerms): void {
    this.terms.set(productId, terms);
  }

  /** ADR-0060 §3: the SLA of the policy `companyId` is assigned in the product. */
  configureCompany(productId: string, companyId: string, terms: LevelSlaTerms): void {
    this.byCompany.set(`${productId}:${companyId}`, terms);
  }

  termsOf(productId: string, companyId: string | null): Promise<Option<LevelSlaTerms>> {
    const product = this.terms.get(productId);
    const terms = product === undefined ? undefined : companyId === null ? product : (this.byCompany.get(`${productId}:${companyId}`) ?? product);
    return Promise.resolve(terms === undefined ? None : Some(terms));
  }
}

/** The id of the default policy `levelSlaOn` answers (ADR-0060 §1). */
export const DEFAULT_LEVEL_SLA_POLICY = '00000000-0000-7000-8000-00000000f0d0';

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
 * level of 2 or more has `targets` (the defaults of ADR-0058 §8 unless told otherwise; `byLevel` overrides a level), and every team measures the take except
 * `unmeasuredTakeTeamIds` (ADR-0136).
 */
export function levelSlaOn(override: Partial<Omit<LevelSlaTerms, 'targetsFor' | 'measuresTakeAt' | 'unmeasuredTakeTeamIds'>> & { unmeasuredTakeTeamIds?: readonly string[]; targets?: Readonly<Record<LevelSlaPriority, LevelSlaTargets>>; byLevel?: Readonly<Record<number, Readonly<Record<LevelSlaPriority, LevelSlaTargets>>>> } = {}): LevelSlaTerms {
  const { targets = DEFAULT_LEVEL_TARGETS, byLevel = {}, unmeasuredTakeTeamIds = [], ...rest } = override;
  return {
    policyId: DEFAULT_LEVEL_SLA_POLICY,
    enabled: true,
    enabledAt: new Date(0),
    calendar: BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY } }).unwrap(),
    calendarHistory: [],
    targetsFor: (level, priority) => (level < 2 ? undefined : (byLevel[level] ?? targets)[priority]),
    unmeasuredTakeTeamIds,
    measuresTakeAt: (teamId) => !unmeasuredTakeTeamIds.includes(teamId),
    ...rest,
  };
}

/** ADR-0076 §2: the related tickets of each ticket, set by the test, each with when it was related (oldest first, as the store answers). */
export class FakeRelatedTicketsReader implements RelatedTicketsReader {
  private readonly related = new Map<string, Array<{ ticketId: string; relatedAt: Date }>>();

  put(ticketId: string, relatedTicketIds: readonly string[], relatedAt = new Date(0)): void {
    this.related.set(ticketId, [...(this.related.get(ticketId) ?? []), ...relatedTicketIds.map((id) => ({ ticketId: id, relatedAt }))]);
  }

  relatedTicketIdsOf(ticketId: string, relatedBy?: Date): Promise<readonly string[]> {
    const rows = this.related.get(canonicalUuid(ticketId) ?? '') ?? [];
    return Promise.resolve(rows.filter((row) => relatedBy === undefined || row.relatedAt <= relatedBy).map((row) => row.ticketId));
  }
}

/** `EscalateTicket` for a ticket with no related tickets: nothing to read, nothing to schedule. */
export const noRelatedLinks = (): EscalationRelatedLinks => ({ reader: new FakeRelatedTicketsReader(), scheduler: { schedule: () => Promise.reject(new Error('Nothing is scheduled without related tickets')) } });
