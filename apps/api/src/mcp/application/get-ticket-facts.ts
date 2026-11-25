import { MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { EscalationSummaryRow } from '../../escalations/application/escalation-queries.js';
import type { EscalatedTicketNotFoundError } from '../../escalations/domain/escalation.errors.js';
import type { EscalationState } from '../../escalations/domain/escalation.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { SlaStanding } from '../../shared/kernel/sla-clock.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AgentTicketView, GetTicketQuery, TicketView } from '../../ticketing/application/get-ticket.js';
import type { ListRelatedTicketsError, RelatedTicketRow } from '../../ticketing/application/list-related-tickets.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketPriority } from '../../ticketing/domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';

/** ADR-0077 §3: an escalation as facts: never its reason, summary, questions, answers, notes or closing text, nor the subjects of its tickets. */
export interface EscalationFactsView {
  readonly escalationId: string;
  /** The product it belongs to, for its link. */
  readonly productId: string;
  readonly state: EscalationState;
  readonly teamName: string | null;
  readonly level: number;
  readonly assigneeName: string | null;
  /** The level SLA badge of its current leg (ADR-0058 §6), `null` without clocks or with the product's SLA off. */
  readonly sla: { readonly take: SlaStanding; readonly resolve: SlaStanding } | null;
  readonly linkedTickets: number;
}

/** ADR-0104 §3: a related ticket as facts: its number, status and its category, and product, with the ids a link needs. Never its subject or its customer. */
export interface RelatedTicketFactsView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly productName: string | null;
  readonly statusName: string | null;
  readonly statusCategory: StatusCategory;
}

/** ADR-0077 §3: a ticket as facts, the ids a link needs and the names an assistant can read. Never an e-mail, a message, an excerpt or an attachment. */
export interface TicketFactsView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly productName: string | null;
  readonly subject: string | null;
  readonly contactName: string;
  readonly companyName: string | null;
  readonly statusName: string | null;
  readonly statusCategory: StatusCategory;
  readonly priority: TicketPriority;
  readonly topicName: string | null;
  readonly assigneeName: string | null;
  /** The SLA badge (ADR-0058 §4), `null` without clocks or with the product's SLA off. */
  readonly sla: { readonly firstResponse: SlaStanding; readonly resolution: SlaStanding } | null;
  readonly escalations: readonly EscalationFactsView[];
  /** ADR-0104 §3: at most `MCP_TOOL_ROWS` related tickets the agent may read, newest relation first. */
  readonly related: readonly RelatedTicketFactsView[];
  /** There may be more related tickets the agent may read than `related` shows: relations were left unread. Never a count, which could reveal the unreadable ones. */
  readonly moreRelated: boolean;
}

export interface GetTicketFactsDeps {
  readonly facts: TicketFactsReader;
  /** `GetTicket`: the panel's own read, which decides whether the actor may see the ticket. */
  readonly tickets: { execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> };
  /** `ListTicketEscalations`: the panel's own list, which decides which escalations of the ticket the actor may see. */
  readonly escalations: { execute(query: { readonly actor: ActorRef; readonly ticketId: string }): Promise<Result<readonly EscalationSummaryRow[], EscalatedTicketNotFoundError>> };
  /** `ListRelatedTickets` (ADR-0076 §1): the panel's own list of the related tickets, for the owner help desk only. */
  readonly related: { execute(query: { readonly actor: ActorRef; readonly ticketId: string }): Promise<Result<readonly RelatedTicketRow[], ListRelatedTicketsError>> };
  readonly teams: { nameOf(teamId: string): Promise<Option<string>> };
  readonly agents: AgentDirectory;
}

/**
 * The most related tickets one `get_ticket` call authorizes (one `GetTicket` read each). Three times the rows it shows: in one help desk almost every related
 * ticket is readable (ADR-0076 §1 relates tickets of the same help desk), so 30 fills the 10 rows unless two out of three are refused, while one call never
 * fans out to the 200 relations a ticket may have.
 */
export const RELATED_READ_CAP = 3 * MCP_TOOL_ROWS;

const nameOr = (found: Option<string>): string | null => (found.isSome() ? found.unwrap() : null);

/**
 * The `get_ticket` tool of ADR-0077 §2 (`GetTicket` plus `ListTicketEscalations`), as the agent who asks: what the agent does not see in the panel is
 * not seen here either (§1). The number is only a way to find the ticket; whether the agent may read it is `GetTicket`'s policy, and a refusal answers
 * exactly like a number nobody has (§2), so nobody learns which tickets exist. Only agents read tickets through an assistant. It writes nothing.
 */
export class GetTicketFacts {
  constructor(private readonly deps: GetTicketFactsDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly number: string }): Promise<Result<TicketFactsView, TicketNotFoundError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT') return Err(new TicketNotFoundError());
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err(new TicketNotFoundError());
    const ticketId = id.unwrap();
    const read = await this.deps.tickets.execute({ actor, ticketId });
    if (read.isErr()) return Err(new TicketNotFoundError());
    const view = read.unwrap();
    if (view.viewer !== 'AGENT') return Err(new TicketNotFoundError());
    const found = await this.deps.facts.factsOf(ticketId);
    if (found.isNone()) return Err(new TicketNotFoundError());
    const facts = found.unwrap();
    const listed = await this.deps.escalations.execute({ actor, ticketId });
    const rows = listed.isOk() ? listed.unwrap().slice(0, MCP_TOOL_ROWS) : [];
    return Ok({
      ticketId,
      productId: view.productId,
      number: view.number,
      productName: facts.productName,
      subject: facts.subject,
      contactName: facts.contactName,
      companyName: facts.companyName,
      statusName: facts.statusName,
      statusCategory: view.statusCategory,
      priority: view.priority,
      topicName: facts.topicName,
      assigneeName: facts.assigneeName,
      sla: view.sla === undefined ? null : { firstResponse: view.sla.firstResponse.standing, resolution: view.sla.resolution.standing },
      escalations: await Promise.all(rows.map((row) => escalationFactsOf(row, this.deps))),
      ...(await this.relatedOf(actor, ticketId)),
    });
  }

  /**
   * ADR-0104 §3: the related tickets as facts, each read with the same policy as the ticket itself (`GetTicket`); one the agent may not read is left out
   * silently and never counted, so the answer does not reveal it exists. At most `RELATED_READ_CAP` reads per call. An agent who may not list them (outside the owner help desk) gets none, without error.
   */
  private async relatedOf(actor: ActorRef, ticketId: string): Promise<Pick<TicketFactsView, 'related' | 'moreRelated'>> {
    const listed = await this.deps.related.execute({ actor, ticketId });
    if (listed.isErr()) return { related: [], moreRelated: false };
    const rows = listed.unwrap();
    const visible: AgentTicketView[] = [];
    let examined = 0;
    // In the order of the relations, each batch only as large as the rows still missing, so it stops as soon as the list is full or the cap is reached.
    while (visible.length < MCP_TOOL_ROWS && examined < Math.min(rows.length, RELATED_READ_CAP)) {
      const batch = rows.slice(examined, examined + Math.min(MCP_TOOL_ROWS - visible.length, RELATED_READ_CAP - examined));
      examined += batch.length;
      const reads = await Promise.all(batch.map((row) => this.deps.tickets.execute({ actor, ticketId: row.id })));
      for (const read of reads) {
        if (read.isErr()) continue;
        const view = read.unwrap();
        if (view.viewer === 'AGENT') visible.push(view);
      }
    }
    const related = await Promise.all(
      visible.map(async (view): Promise<RelatedTicketFactsView> => {
        const found = await this.deps.facts.factsOf(view.id);
        const facts = found.isSome() ? found.unwrap() : undefined;
        return { ticketId: view.id, productId: view.productId, number: view.number, productName: facts?.productName ?? null, statusName: facts?.statusName ?? null, statusCategory: view.statusCategory };
      }),
    );
    return { related, moreRelated: examined < rows.length };
  }
}

/** The names an escalation's facts need. */
export interface EscalationFactsNames {
  readonly teams: { nameOf(teamId: string): Promise<Option<string>> };
  readonly agents: AgentDirectory;
}

/** ADR-0077 §3: a row of a list of escalations as facts: names in place of ids, the count of its tickets and never a text a person wrote. */
export async function escalationFactsOf(row: EscalationSummaryRow, names: EscalationFactsNames): Promise<EscalationFactsView> {
  const [teamName, assigneeName] = await Promise.all([
    names.teams.nameOf(row.teamId).then(nameOr),
    row.takerId === null ? Promise.resolve(null) : names.agents.displayNameOf(row.takerId).then(nameOr),
  ]);
  return {
    escalationId: row.id,
    productId: row.productId,
    state: row.state,
    teamName,
    level: row.level,
    assigneeName,
    sla: row.sla === null ? null : { take: row.sla.take.standing, resolve: row.sla.resolve.standing },
    linkedTickets: row.ticketIds.length,
  };
}
