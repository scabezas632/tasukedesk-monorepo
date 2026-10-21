import type { EscalationSummaryRow, ListMyHelpDeskEscalations, ListTeamEscalations } from '../../escalations/application/escalation-queries.js';
import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { ListTickets, TicketListItem } from '../../ticketing/application/list-tickets.js';
import type { HomeContent, HomeEscalationRow, HomeSection, HomeSlaBadge, HomeSlaTone, HomeTicketFacts, HomeTicketRow } from './ports/slack-home.js';
import type { TicketDigests } from './ports/slack-threads.js';

type UseCase<T extends { execute(...args: never[]): unknown }> = Pick<T, 'execute'>;

/** ADR-0074 §2: five rows a section, read with one more to know whether there are others. */
const SHOWN = 5;
const READ = SHOWN + 1;
/** «Mis tickets»: the open categories, as the help desk's «assigned to me» view reads them (ADR-0062). */
const OPEN_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] as const;
/** ADR-0025: the help desk is the level-1 team; section 5 is the queues of specialist teams. */
const HELP_DESK_LEVEL = 1;

/** What section 5 needs of a team: its name for the rows and its level to tell a specialist team. */
export interface HomeTeam {
  readonly name: string;
  readonly level: number;
}

/** Application port: a team of the organization by id, `undefined` for one it does not have. */
export interface HomeTeams {
  teamOf(teamId: string): Promise<HomeTeam | undefined>;
}

export interface ComposeSlackHomeDeps {
  readonly listTickets: UseCase<ListTickets>;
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

type SectionName = 'myTickets' | 'myEscalations' | 'teamEscalations';

/**
 * ADR-0074 §1, §2, §6: the agent's Home, read AS the agent with the panel's own use cases, so Slack never sees more than the panel (ADR-0037 §1): section 2
 * (`ListTickets`, assigned to me, open, inbox order), section 4 (`ListMyHelpDeskEscalations`, «assigned to me»; empty for an agent in no help desk) and
 * section 5 (`ListTeamEscalations` of each specialist team the agent is a member of, merged nearest due first; a supervisor's queues of other teams are not
 * read). Each section is read on its own: a fault fails that section and a refusal hides it, never the whole Home. What a row says comes from the threads'
 * digests (never the list's own subject, excerpt or contact display name) and facts with no personal data. It writes nothing.
 */
export class ComposeSlackHome {
  constructor(private readonly deps: ComposeSlackHomeDeps) {}

  async execute(query: { readonly actor: AgentActorRef }): Promise<HomeContent> {
    const { actor } = query;
    const at = this.deps.clock.now();
    const teams = await this.specialistTeamsOf(actor);
    const [myTickets, myEscalations, team] = await Promise.all([this.myTickets(actor, at), this.myEscalations(actor, at), this.teamEscalations(actor, teams, at)]);
    return { at, myTickets, myEscalations, teamEscalations: team.section, teamIds: team.teamIds };
  }

  private myTickets(actor: AgentActorRef, at: Date): Promise<HomeSection<HomeTicketRow>> {
    return this.isolated('myTickets', async () => {
      const page = await this.deps.listTickets.execute({ actor, assignees: ['me'], statusCategories: [...OPEN_CATEGORIES], sort: 'triage', limit: READ });
      if (page.isErr()) return this.refused('myTickets', page.unwrapErr());
      const { items, nextCursor } = page.unwrap();
      const rows = await Promise.all(items.slice(0, SHOWN).map((item) => this.ticketRow(item, at)));
      return { kind: 'ROWS', rows, more: items.length > SHOWN || nextCursor !== null };
    });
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

  /** The specialist teams the agent is a member of now (the actor's teams come from Tasuke, never from Slack: golden rule 9). */
  private async specialistTeamsOf(actor: AgentActorRef): Promise<readonly string[]> {
    const teams: string[] = [];
    for (const teamId of actor.teamIds) {
      const team = await this.deps.teams.teamOf(teamId).catch(() => undefined);
      if (team !== undefined && team.level > HELP_DESK_LEVEL) teams.push(teamId);
    }
    return teams;
  }

  private async ticketRow(item: TicketListItem, at: Date): Promise<HomeTicketRow> {
    const sla = item.sla === undefined ? null : homeSlaBadgeOf([item.sla.firstResponse, item.sla.resolution], at);
    return { ticket: await this.factsOf(item.id, item.number, item.subject !== null), sla };
  }

  private escalationRows(actor: AgentActorRef, items: readonly EscalationSummaryRow[], at: Date): Promise<HomeEscalationRow[]> {
    return Promise.all(
      items.map(async (item): Promise<HomeEscalationRow> => {
        const first = item.tickets[0];
        const [ticket, team] = await Promise.all([first === undefined ? null : this.factsOf(first.id, first.number, first.subject !== null), this.deps.teams.teamOf(item.teamId)]);
        return {
          escalationId: item.id,
          ticket,
          state: item.state,
          teamName: team?.name ?? null,
          level: item.level,
          sla: item.sla === null ? null : homeSlaBadgeOf([item.sla.take, item.sla.resolve], at),
          linkedTickets: item.ticketIds.length,
          yours: item.takerId === actor.agentId,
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
