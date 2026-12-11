import { MCP_ATTACHMENT_NAME_LENGTH, MCP_ATTACHMENT_NAMES, MCP_FIELD_LABEL_LENGTH, MCP_FIELD_VALUE_LENGTH, MCP_TAG_NAME_LENGTH, MCP_TEXT_CONTINUES_SUFFIX, MCP_TICKET_DATA_FIELDS, MCP_TICKET_DATA_TAGS, MCP_TOOL_ROWS } from '@tasuke/contracts';
import type { EscalationSummaryRow } from '../../escalations/application/escalation-queries.js';
import type { EscalatedTicketNotFoundError } from '../../escalations/domain/escalation.errors.js';
import type { EscalationState } from '../../escalations/domain/escalation.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { SlaStanding } from '../../shared/kernel/sla-clock.js';
import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AgentTicketView, GetTicketQuery, TicketView } from '../../ticketing/application/get-ticket.js';
import type { ListRelatedTicketsError, RelatedTicketRow } from '../../ticketing/application/list-related-tickets.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { TicketData, TicketDataFile, TicketDataReader } from '../../ticketing/application/ports/ticket-data.reader.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketPriority } from '../../ticketing/domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { CustomFieldDefinitionType } from '../../ticketing/domain/ticket-custom-fields.js';
import { MCP_CONVERSATION_SCOPE, MCP_TICKET_DATA_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpContentAccess } from './mcp-content-access.js';
import type { McpCaller } from './mcp-caller.js';

/** ADR-0077 §3: an escalation as facts: never its reason, summary, questions, answers, notes or closing text, nor the subjects of its tickets. */
export interface EscalationFactsView {
  readonly escalationId: string;
  /** The product it belongs to, for its link. */
  readonly productId: string;
  readonly state: EscalationState;
  readonly teamName: string | null;
  readonly level: number;
  readonly assigneeName: string | null;
  /** The level SLA badge of its current leg (ADR-0058 §6), `null` without clocks or with the product's SLA off; `take: null` without a live take clock (ADR-0136 §5). */
  readonly sla: { readonly take: SlaStanding | null; readonly resolve: SlaStanding } | null;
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

/** ADR-0104 §5: one custom field value as `get_ticket` answers it: its label cut at 60 characters, its text at 500 with the continuation mark. PERSONAL DATA in a `TEXT`. */
export interface TicketDataFieldView {
  readonly key: string;
  readonly label: string;
  readonly type: CustomFieldDefinitionType;
  readonly value: string;
  readonly truncated: boolean;
  /**
   * ADR-0143 §10: a `FILE` field's files (at most `MCP_ATTACHMENT_NAMES`, name cut at `MCP_ATTACHMENT_NAME_LENGTH`), only when the public messages key and scope
   * passed too, and `moreFiles` how many are left out; absent otherwise (the `value` is then the count alone). PERSONAL DATA in a name.
   */
  readonly files?: readonly TicketDataFile[];
  readonly moreFiles?: number;
}

/** ADR-0104 §2, §5: the ticket data within the caps of `get_ticket`, and how many of each are left out. */
export interface TicketDataView {
  readonly tags: readonly string[];
  readonly moreTags: number;
  readonly companyTags: readonly string[];
  readonly moreCompanyTags: number;
  readonly fields: readonly TicketDataFieldView[];
  readonly moreFields: number;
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
  readonly sla: { readonly firstResponse: SlaStanding | null; readonly resolution: SlaStanding } | null;
  readonly escalations: readonly EscalationFactsView[];
  /** ADR-0104 §3: at most `MCP_TOOL_ROWS` related tickets the agent may read, newest relation first. */
  readonly related: readonly RelatedTicketFactsView[];
  /** There may be more related tickets the agent may read than `related` shows: relations were left unread. Never a count, which could reveal the unreadable ones. */
  readonly moreRelated: boolean;
  /** ADR-0104 §5: only when the ticket data passes its checks; absent otherwise, without saying why. */
  readonly ticketData?: TicketDataView;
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
  /** ADR-0104 §7: the two keys of the ticket data, read on every call. */
  readonly access: Pick<McpContentAccess, 'kindsFor'>;
  /** ADR-0104 §2, §4: the ticket data, read on the ticketing side with the contact's e-mail replaced. */
  readonly data: Pick<TicketDataReader, 'dataOf'>;
  readonly logger: AppLogger;
}

/**
 * The most related tickets one `get_ticket` call authorizes (one `GetTicket` read each). Three times the rows it shows: in one help desk almost every related
 * ticket is readable (ADR-0076 §1 relates tickets of the same help desk), so 30 fills the 10 rows unless two out of three are refused, while one call never
 * fans out to the 200 relations a ticket may have.
 */
export const RELATED_READ_CAP = 3 * MCP_TOOL_ROWS;

const nameOr = (found: Option<string>): string | null => (found.isSome() ? found.unwrap() : null);

const tagNames = (names: readonly string[]): readonly string[] => names.slice(0, MCP_TICKET_DATA_TAGS).map((name) => cutToCodePoints(name, MCP_TAG_NAME_LENGTH).text);

/** ADR-0104 §4: a file name is cut with an ellipsis within the cap, as the names of a message's files are. */
const fileNameWithin = (name: string): string => {
  const cut = cutToCodePoints(name, MCP_ATTACHMENT_NAME_LENGTH);
  return cut.truncated ? `${cutToCodePoints(name, MCP_ATTACHMENT_NAME_LENGTH - 1).text}…` : cut.text;
};

/** ADR-0104 §5: the ticket data within the caps of `get_ticket`, in the order the reader gave. `withFiles`: the public messages key and scope passed (ADR-0143 §10). */
function ticketDataViewOf(data: TicketData, withFiles: boolean): TicketDataView {
  return {
    tags: tagNames(data.tags),
    moreTags: Math.max(0, data.tags.length - MCP_TICKET_DATA_TAGS),
    companyTags: tagNames(data.companyTags),
    moreCompanyTags: Math.max(0, data.companyTags.length - MCP_TICKET_DATA_TAGS),
    fields: data.fields.slice(0, MCP_TICKET_DATA_FIELDS).map((field) => {
      const value = cutToCodePoints(field.text, MCP_FIELD_VALUE_LENGTH);
      return {
        key: field.key,
        label: cutToCodePoints(field.label, MCP_FIELD_LABEL_LENGTH).text,
        type: field.type,
        value: value.truncated ? `${value.text}${MCP_TEXT_CONTINUES_SUFFIX}` : value.text,
        truncated: value.truncated,
        ...(withFiles && field.files !== undefined
          ? {
              files: field.files.slice(0, MCP_ATTACHMENT_NAMES).map((file) => ({ name: fileNameWithin(file.name), contentType: file.contentType, size: file.size })),
              moreFiles: Math.max(0, field.files.length - MCP_ATTACHMENT_NAMES),
            }
          : {}),
      };
    }),
    moreFields: Math.max(0, data.fields.length - MCP_TICKET_DATA_FIELDS),
  };
}

/**
 * The `get_ticket` tool of ADR-0077 §2 (`GetTicket` plus `ListTicketEscalations`), as the agent who asks: what the agent does not see in the panel is
 * not seen here either (§1). The number is only a way to find the ticket; whether the agent may read it is `GetTicket`'s policy, and a refusal answers
 * exactly like a number nobody has (§2), so nobody learns which tickets exist. Only agents read tickets through an assistant. It writes nothing.
 */
export class GetTicketFacts {
  constructor(private readonly deps: GetTicketFactsDeps) {}

  async execute(query: McpCaller & { readonly number: string }): Promise<Result<TicketFactsView, TicketNotFoundError>> {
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
    const ticketData = await this.ticketDataOf(query, ticketId, view.productId);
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
      sla: view.sla === undefined ? null : { firstResponse: view.sla.firstResponse?.standing ?? null, resolution: view.sla.resolution.standing },
      escalations: await Promise.all(rows.map((row) => escalationFactsOf(row, this.deps))),
      ...(await this.relatedOf(actor, ticketId)),
      ...(ticketData === undefined ? {} : { ticketData }),
    });
  }

  /**
   * ADR-0104 §5, after the policy (the agent read the ticket): the ticket data only with the client's permission and the product's switch (step 2 and 3, read now)
   * and, through OAuth, `mcp:ticket-data` in the token; Slackbot has no scopes (ADR-0077 §5). Whatever fails, a read that throws included, the data is left out without saying why.
   */
  private async ticketDataOf(caller: McpCaller, ticketId: string, productId: string): Promise<TicketDataView | undefined> {
    if (caller.scopes !== undefined && !caller.scopes.includes(MCP_TICKET_DATA_SCOPE)) return undefined;
    try {
      const kinds = await this.deps.access.kindsFor(caller.client, productId);
      if (!kinds.includes('ticketData')) return undefined;
      // ADR-0143 §10: a FILE field's names, type and size need the public messages key and scope as well; without them only its count travels.
      const withFiles = kinds.includes('conversation') && (caller.scopes === undefined || caller.scopes.includes(MCP_CONVERSATION_SCOPE));
      const found = await this.deps.data.dataOf(ticketId, { fileNames: withFiles });
      return found.isSome() ? ticketDataViewOf(found.unwrap(), withFiles) : undefined;
    } catch (error) {
      // The data is an addition to the facts: a read that fails leaves it out (fail closed) and the facts still answer. Never a message: it may carry the data.
      this.deps.logger.warn('mcp_ticket_data_unavailable', { errorName: error instanceof Error ? error.name : 'Unknown' });
      return undefined;
    }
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
    sla: row.sla === null ? null : { take: row.sla.take?.standing ?? null, resolve: row.sla.resolve.standing },
    linkedTickets: row.ticketIds.length,
  };
}
