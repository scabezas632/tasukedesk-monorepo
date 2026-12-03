import type { EscalationSummaryRow, ListMyHelpDeskEscalations, ListTeamEscalations } from '../../escalations/application/escalation-queries.js';
import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { CountTicketsByStatus } from '../../ticketing/application/count-tickets-by-status.js';
import type { ListTickets, TicketListItem } from '../../ticketing/application/list-tickets.js';
import type { HomeContent, HomeEscalationRow, HomePendingUnassigned, HomeProductTickets, HomeSection, HomeSlaBadge, HomeSlaTone, HomeTicketFacts, HomeTicketRow } from './ports/slack-home.js';
import type { TicketDigests } from './ports/slack-threads.js';

type UseCase<T extends { execute(...args: never[]): unknown }> = Pick<T, 'execute'>;

/** ADR-0074 §2: five rows a section, read with one more to know whether there are others. */
const SHOWN = 5;
const READ = SHOWN + 1;
/** «Mis tickets»: the open categories, as the help desk's «assigned to me» view reads them (ADR-0062). */
const OPEN_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] as const;
/** ADR-0025: the help desk is the level-1 team; section 3 is for its members and section 5 is the queues of specialist teams. */
const HELP_DESK_LEVEL = 1;
/** ADR-0121 §7: the products whose tickets a viewer's Home shows, so a Home with every section full stays under Slack's 100 blocks; the panel lists the rest. */
const VIEWER_PRODUCTS_SHOWN = 3;
/** Section 3 (ADR-0074 §1): the sync role, never a status name (golden rule 5). */
const PENDING_COMMUNICATION = 'PENDING_COMMUNICATION';

/** What the Home needs of a team: its name for the rows, its level to tell the help desk from a specialist team, and its product for the counts. */
export interface HomeTeam {
  readonly name: string;
  readonly level: number;
  readonly productId: string;
}

/** Application port: a team of the organization by id, `undefined` for one it does not have. */
export interface HomeTeams {
  teamOf(teamId: string): Promise<HomeTeam | undefined>;
}

export interface ComposeSlackHomeDeps {
  readonly listTickets: UseCase<ListTickets>;
  /** ADR-0064 §5: the inbox's counts by status, for the one exact total of the Home (section 3). */
  readonly countTickets: UseCase<CountTicketsByStatus>;
  readonly myEscalations: UseCase<ListMyHelpDeskEscalations>;
  readonly teamEscalations: UseCase<ListTeamEscalations>;
  /** What the internal threads say of a ticket: the contact by name, the subject with the contact's exact e-mail replaced (ADR-0070 §6). */
  readonly digests: Pick<TicketDigests, 'ticketOf'>;
  readonly teams: HomeTeams;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** One clock as a badge reads it: a ticket's customer clocks (ADR-0058 §4) or an escalation's level clocks (§6). */
export interface HomeSlaClock {
  readonly state: string;
  readonly standing: string;
  readonly dueAt: Date | null;
}

/** ADR-0074 §2: the product a set of teams shares, which a link to their queue opens in; `null` for none or several. */
const oneProductOf = (teams: readonly { readonly team: HomeTeam }[]): string | null => {
  const products = new Set(teams.map(({ team }) => team.productId));
  return products.size === 1 ? ([...products][0] ?? null) : null;
};

const RANK: Record<HomeSlaTone, number> = { BREACHED: 4, AT_RISK: 3, ON_TIME: 2, PAUSED: 1 };

/**
 * The badge of a set of clocks, as the panel's inbox row shows it: the most urgent running clock (breached, then at risk, then on time; among equals the one
 * due first; one past its due instant reads as breached), else a paused one, else none (met or stopped clocks show nothing in a row).
 */
export function homeSlaBadgeOf(clocks: readonly HomeSlaClock[], now: Date): HomeSlaBadge | null {
  let best: HomeSlaBadge | null = null;
  for (const clock of clocks) {
    const badge = clockBadge(clock, now);
    if (badge === null) continue;
    const dueFirst = badge.dueAt !== null && best?.dueAt !== null && best !== null && badge.dueAt.getTime() < best.dueAt.getTime();
    if (best === null || RANK[badge.tone] > RANK[best.tone] || (RANK[badge.tone] === RANK[best.tone] && dueFirst)) best = badge;
  }
  return best;
}

function clockBadge(clock: HomeSlaClock, now: Date): HomeSlaBadge | null {
  if (clock.state === 'PAUSED') return { tone: 'PAUSED', dueAt: null };
  if (clock.state !== 'RUNNING' || clock.dueAt === null) return null;
  if (clock.standing === 'BREACHED' || clock.dueAt.getTime() <= now.getTime()) return { tone: 'BREACHED', dueAt: clock.dueAt };
  return { tone: clock.standing === 'AT_RISK' ? 'AT_RISK' : 'ON_TIME', dueAt: clock.dueAt };
}

type SectionName = 'productTickets' | 'slaAtRisk' | 'myTickets' | 'pendingCommunication' | 'pendingUnassigned' | 'myEscalations' | 'teamEscalations';
type MyTicketsQuery = Omit<Parameters<ListTickets['execute']>[0], 'actor' | 'limit'>;
/** «Mis tickets» and section 1 read the open categories assigned to me. */
const MY_OPEN = { assignees: ['me'], statusCategories: [...OPEN_CATEGORIES] } as const;

/**
 * ADR-0074 §1, §2, §6: the agent's Home, read AS the agent with the panel's own use cases, so Slack never sees more than the panel (ADR-0037 §1): section 1
 * (`ListTickets`, assigned to me, open, at risk or breached, nearest due first), section 2 (the same without the tickets section 1 shows, inbox order), section 3
 * (help desk agents: my tickets in the PENDING_COMMUNICATION role status, and the count by status of my help desk's unassigned ones, the only exact total),
 * section 4 (`ListMyHelpDeskEscalations`, «assigned to me»; empty for an agent in no help desk) and section 5 (`ListTeamEscalations` of each specialist team the
 * agent is a member of, merged nearest due first; a supervisor's queues of other teams are not read). Each section is read on its own: a fault fails that section
 * and a refusal hides it, never the whole Home. What a row says comes from the threads' digests (never the list's own subject, excerpt or contact display name)
 * and facts with no personal data. ADR-0121 §7: a viewer («Lector») is never assigned nor in a team, so it gets, after section 5, the open tickets of each product where
 * it reads (`ListTickets` for that product, inbox order); an agent that is only a viewer reads no section of its own tickets. It writes nothing.
 */
export class ComposeSlackHome {
  constructor(private readonly deps: ComposeSlackHomeDeps) {}

  async execute(query: { readonly actor: AgentActorRef }): Promise<HomeContent> {
    const { actor } = query;
    const at = this.deps.clock.now();
    const teams = await this.teamsOf(actor);
    const specialist = teams.filter(({ team }) => team.level > HELP_DESK_LEVEL);
    const helpDesk = teams.filter(({ team }) => team.level === HELP_DESK_LEVEL);
    const owners = new Set(helpDesk.map(({ teamId }) => teamId));
    const mine = async (): Promise<{ slaAtRisk: HomeSection<HomeTicketRow>; myTickets: HomeSection<HomeTicketRow> }> => {
      const slaAtRisk = await this.tickets('slaAtRisk', actor, { ...MY_OPEN, slaAtRisk: true, sort: 'due' }, [], at, owners);
      // ADR-0074 §1: a ticket section 1 shows is not repeated in «Mis tickets».
      const shown = slaAtRisk.kind === 'ROWS' ? slaAtRisk.rows.map((row) => row.ticket.ticketId) : [];
      return { slaAtRisk, myTickets: await this.tickets('myTickets', actor, { ...MY_OPEN, sort: 'triage' }, shown, at, owners) };
    };
    const viewerOnly = actor.memberships.length > 0 && actor.memberships.every((membership) => membership.role === 'VIEWER');
    const hidden = { kind: 'HIDDEN' } as const;
    const [first, pendingCommunication, pendingUnassigned, myEscalations, team, productTickets] = await Promise.all([
      viewerOnly ? Promise.resolve({ slaAtRisk: hidden, myTickets: hidden }) : mine(),
      helpDesk.length === 0 ? Promise.resolve<HomeSection<HomeTicketRow>>({ kind: 'HIDDEN' }) : this.tickets('pendingCommunication', actor, { assignees: ['me'], syncRole: PENDING_COMMUNICATION, sort: 'triage' }, [], at, owners),
      this.pendingUnassigned(actor, helpDesk),
      this.myEscalations(actor, at),
      this.teamEscalations(actor, specialist.map(({ teamId }) => teamId), at),
      this.productTickets(actor, at),
    ]);
    const teamProductId = oneProductOf(specialist.filter(({ teamId }) => team.teamIds.includes(teamId)));
    return { at, ...first, pendingCommunication, pendingUnassigned, myEscalations, teamEscalations: team.section, teamIds: team.teamIds, teamProductId, productTickets };
  }

  /** ADR-0121 §7: the open tickets of each product where the agent is a viewer, read as the agent (the list's scope decides), each on its own. */
  private productTickets(actor: AgentActorRef, at: Date): Promise<HomeProductTickets[]> {
    const read = actor.memberships.filter((membership) => membership.role === 'VIEWER').slice(0, VIEWER_PRODUCTS_SHOWN);
    return Promise.all(
      read.map(async ({ productId }): Promise<HomeProductTickets> => {
        const section = await this.tickets('productTickets', actor, { productId, statusCategories: [...OPEN_CATEGORIES], sort: 'triage' }, [], at, new Set());
        const productName = section.kind === 'ROWS' ? (section.rows[0]?.ticket.productName ?? null) : null;
        return { productId, productName, section };
      }),
    );
  }

  /**
   * A section of my tickets: five rows read with one more, past the `excluded` ones (the rows another section shows): the page asks for as many more as they are, so
   * whether there are others is still known once they are taken out.
   */
  private tickets(
    section: SectionName,
    actor: AgentActorRef,
    query: MyTicketsQuery,
    excluded: readonly string[],
    at: Date,
    owners: ReadonlySet<string>,
  ): Promise<HomeSection<HomeTicketRow>> {
    return this.isolated(section, async () => {
      const page = await this.deps.listTickets.execute({ actor, ...query, limit: READ + excluded.length });
      if (page.isErr()) return this.refused(section, page.unwrapErr());
      const items = page.unwrap().items.filter((item) => !excluded.includes(item.id));
      const rows = await Promise.all(items.slice(0, SHOWN).map((item) => this.ticketRow(item, at, owners)));
      return { kind: 'ROWS', rows, more: items.length > SHOWN };
    });
  }

  /**
   * ADR-0074 §1, §2: how many tickets each help desk team of mine owns in its product's PENDING_COMMUNICATION status with nobody assigned, as the inbox counts them by
   * status with the same filters (ADR-0064 §5), summed. `null` when it cannot be read or is refused: the line is left out and the rest still shows.
   */
  private async pendingUnassigned(actor: AgentActorRef, helpDesk: readonly { readonly teamId: string; readonly team: HomeTeam }[]): Promise<HomePendingUnassigned | null> {
    if (helpDesk.length === 0) return null;
    try {
      let [count, capped] = [0, false];
      for (const { teamId, team } of helpDesk) {
        const counted = await this.deps.countTickets.execute({ actor, productId: team.productId, ownerTeamIds: [teamId], assignees: ['unassigned'], syncRole: PENDING_COMMUNICATION });
        if (counted.isErr()) {
          this.refused('pendingUnassigned', counted.unwrapErr());
          return null;
        }
        for (const row of counted.unwrap().counts) [count, capped] = [count + row.count, capped || row.capped];
      }
      return { count, capped, teamIds: helpDesk.map(({ teamId }) => teamId), productId: oneProductOf(helpDesk) };
    } catch (error) {
      this.deps.logger.warn('slack_home_section_failed', { section: 'pendingUnassigned', error: error instanceof Error ? error.name : 'unknown' });
      return null;
    }
  }

  private myEscalations(actor: AgentActorRef, at: Date): Promise<HomeSection<HomeEscalationRow>> {
    return this.isolated('myEscalations', async () => {
      const page = await this.deps.myEscalations.execute({ actor, scope: 'assigned', limit: READ });
      if (page.isErr()) return this.refused('myEscalations', page.unwrapErr());
      const { items, nextCursor } = page.unwrap();
      return { kind: 'ROWS', rows: await this.escalationRows(actor, items.slice(0, SHOWN), at), more: items.length > SHOWN || nextCursor !== null };
    });
  }

  private async teamEscalations(actor: AgentActorRef, teamIds: readonly string[], at: Date): Promise<{ section: HomeSection<HomeEscalationRow>; teamIds: readonly string[] }> {
    const read: string[] = [];
    const section = await this.isolated<HomeEscalationRow>('teamEscalations', async () => {
      if (teamIds.length === 0) return { kind: 'HIDDEN' };
      const items: EscalationSummaryRow[] = [];
      let more = false;
      for (const teamId of teamIds) {
        const page = await this.deps.teamEscalations.execute({ actor, teamId, limit: READ });
        if (page.isErr()) {
          this.refused('teamEscalations', page.unwrapErr()); // no longer the agent's queue to read: left out, the others still show
          continue;
        }
        read.push(teamId);
        items.push(...page.unwrap().items);
        more ||= page.unwrap().nextCursor !== null;
      }
      if (read.length === 0) return { kind: 'HIDDEN' };
      const ordered = [...items].sort((a, b) => a.levelSlaDueKey.getTime() - b.levelSlaDueKey.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return { kind: 'ROWS', rows: await this.escalationRows(actor, ordered.slice(0, SHOWN), at), more: more || ordered.length > SHOWN };
    });
    return { section, teamIds: section.kind === 'ROWS' ? read : [] };
  }

  /** The teams the agent is a member of now (the actor's teams come from Tasuke, never from Slack: golden rule 9); one that cannot be read is left out. */
  private async teamsOf(actor: AgentActorRef): Promise<readonly { readonly teamId: string; readonly team: HomeTeam }[]> {
    const teams: { teamId: string; team: HomeTeam }[] = [];
    for (const teamId of actor.teamIds) {
      const team = await this.deps.teams.teamOf(teamId).catch(() => undefined);
      if (team !== undefined) teams.push({ teamId, team });
    }
    return teams;
  }

  /** A ticket row; `owners`: the agent's help desk teams, whose tickets may be linked to an escalation (a hint, ADR-0066 §1). */
  private async ticketRow(item: TicketListItem, at: Date, owners: ReadonlySet<string>): Promise<HomeTicketRow> {
    const sla = item.sla === undefined ? null : homeSlaBadgeOf([item.sla.firstResponse, item.sla.resolution].flatMap((clock) => clock ?? []), at); // ADR-0135 §4: a missing or suspended first response is left out
    const linkable = item.ownerTeamId !== null && owners.has(item.ownerTeamId);
    return { ticket: await this.factsOf(item.id, item.number, item.subject !== null), productId: item.productId, sla, linkable };
  }

  private escalationRows(actor: AgentActorRef, items: readonly EscalationSummaryRow[], at: Date): Promise<HomeEscalationRow[]> {
    return Promise.all(
      items.map(async (item): Promise<HomeEscalationRow> => {
        const first = item.tickets[0];
        const [ticket, team] = await Promise.all([first === undefined ? null : this.factsOf(first.id, first.number, first.subject !== null), this.deps.teams.teamOf(item.teamId)]);
        return {
          escalationId: item.id,
          productId: item.productId,
          ticket,
          state: item.state,
          teamName: team?.name ?? null,
          level: item.level,
          sla: item.sla === null ? null : homeSlaBadgeOf([item.sla.take, item.sla.resolve].flatMap((clock) => clock ?? []), at),
          linkedTickets: item.ticketIds.length,
          yours: item.takerId === actor.agentId,
          takeable: item.state === 'PENDING' && actor.teamIds.includes(item.teamId),
        };
      }),
    );
  }

  /**
   * The digest's facts of a ticket; without one, the number alone (never the list's own texts, which hold what people wrote). ADR-0074 §6: the digest's subject
   * is the working subject, else the excerpt of the first message; a message's text never reaches the Home, so without a working subject there is none.
   */
  private async factsOf(ticketId: string, number: string, hasWorkingSubject: boolean): Promise<HomeTicketFacts> {
    const digest = await this.deps.digests.ticketOf(ticketId);
    if (digest === undefined) return { ticketId, number, productName: null, subject: null, contactName: null, companyName: null };
    const subject = hasWorkingSubject ? digest.subject : null;
    return { ticketId, number: digest.number, productName: digest.productName, subject, contactName: digest.contactName, companyName: digest.companyName };
  }

  /** A section read on its own: a fault (an unavailable store, a bug) is a failed section, logged with its class only. */
  private async isolated<R>(section: SectionName, read: () => Promise<HomeSection<R>>): Promise<HomeSection<R>> {
    try {
      return await read();
    } catch (error) {
      this.deps.logger.warn('slack_home_section_failed', { section, error: error instanceof Error ? error.name : 'unknown' });
      return { kind: 'FAILED' };
    }
  }

  /** A refusal of the use case's policy: the agent cannot read it, so it is not shown (logged with its code only). */
  private refused<R>(section: SectionName, error: DomainError): HomeSection<R> {
    this.deps.logger.warn('slack_home_section_refused', { section, code: error.code });
    return { kind: 'HIDDEN' };
  }
}
