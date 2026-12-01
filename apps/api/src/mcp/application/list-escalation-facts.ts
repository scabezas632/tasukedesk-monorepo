import { MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { EscalationSummaryRow, ListMyHelpDeskEscalationsQuery, ListTeamEscalationsQuery } from '../../escalations/application/escalation-queries.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Result } from '../../shared/kernel/result.js';
import { escalationFactsOf } from './get-ticket-facts.js';
import type { EscalationFactsNames, EscalationFactsView } from './get-ticket-facts.js';

/**
 * ADR-0077 §2, ADR-0062 §1: the views of «Mis derivaciones» (`all`, «Todas», the default; `assigned`, «Asignadas a mí»; `opened`, «Derivé yo») and the
 * queue of the agent's teams (`teams`).
 */
export type EscalationFactsListView = 'all' | 'assigned' | 'opened' | 'teams';

export interface EscalationFactsList {
  readonly escalations: readonly EscalationFactsView[];
  /** The team of the queue, for the link to the panel, when the agent is in exactly one team and asked its queue; `null` otherwise. */
  readonly queueTeamId: string | null;
}

type Page = Result<{ readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null }, unknown>;

export interface ListEscalationFactsDeps extends EscalationFactsNames {
  /** `ListMyHelpDeskEscalations`: «Mis derivaciones», limited in the query to the escalations of the agent's help desk teams. */
  readonly helpDesk: { execute(query: ListMyHelpDeskEscalationsQuery): Promise<Page> };
  /** `ListTeamEscalations`: the queue of one team, which its members and the product's supervisors read. */
  readonly teamQueue: { execute(query: ListTeamEscalationsQuery): Promise<Page> };
  readonly logger: AppLogger;
}

/** The order of a team queue (`TEAM_QUEUE_SORT`): the nearest due instant first, then the newest (ids are time-ordered). */
const inQueueOrder = (a: EscalationSummaryRow, b: EscalationSummaryRow): number =>
  a.levelSlaDueKey.getTime() - b.levelSlaDueKey.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const NOTHING: EscalationFactsList = { escalations: [], queueTeamId: null };

/**
 * The `list_my_escalations` tool of ADR-0077 §2 (`ListMyHelpDeskEscalations` and `ListTeamEscalations` of each team of the agent), as the agent who asks:
 * the escalations that concern the agent are those of its help desk teams, in one of the views of «Mis derivaciones», or the ones at its teams' queues.
 * Each use case decides what the agent may read; a queue it may not read is left out, as if it were empty, and so is a queue whose read failed (logged by
 * the error's name only), so the other queues still answer. The queues of several teams are merged in the order of a queue. At most 10 rows, as facts (§3). It writes nothing.
 */
export class ListEscalationFacts {
  constructor(private readonly deps: ListEscalationFactsDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly view?: EscalationFactsListView | undefined }): Promise<EscalationFactsList> {
    const { actor } = query;
    if (actor.type !== 'AGENT') return NOTHING;
    const view = query.view ?? 'all';
    if (view !== 'teams') {
      const page = await this.deps.helpDesk.execute({ actor, scope: view, state: 'open', limit: MCP_TOOL_ROWS });
      return { escalations: page.isOk() ? await this.factsOf(page.unwrap().items) : [], queueTeamId: null };
    }
    const teamIds = [...new Set(actor.teamIds)];
    const pages = await Promise.allSettled(teamIds.map((teamId) => this.deps.teamQueue.execute({ actor, teamId, state: 'open', limit: MCP_TOOL_ROWS })));
    const rows = pages.flatMap((page) => this.rowsOf(page)).sort(inQueueOrder);
    return { escalations: await this.factsOf(rows), queueTeamId: teamIds.length === 1 ? (teamIds[0] ?? null) : null };
  }

  /** The rows of one queue: none when the agent may not read it, or when its read failed (a fault, logged by its name and never by the team). */
  private rowsOf(page: PromiseSettledResult<Page>): readonly EscalationSummaryRow[] {
    if (page.status === 'rejected') {
      this.deps.logger.error('mcp_escalation_queue_failed', { errorName: page.reason instanceof Error ? page.reason.name : 'Unknown' });
      return [];
    }
    return page.value.isOk() ? page.value.unwrap().items : [];
  }

  private factsOf(rows: readonly EscalationSummaryRow[]): Promise<EscalationFactsView[]> {
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
    return Promise.all(unique.slice(0, MCP_TOOL_ROWS).map((row) => escalationFactsOf(row, this.deps)));
  }
}
