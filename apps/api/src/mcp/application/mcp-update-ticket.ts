import type { McpTicketChange, McpTicketChangeRefusal, UpdateTicketToolArguments } from '@tasuke/contracts';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { AssignTicket } from '../../ticketing/application/assign-ticket.js';
import type { ChangeTicketCustomFields } from '../../ticketing/application/change-ticket-custom-fields.js';
import type { ChangeTicketPriority } from '../../ticketing/application/change-ticket-priority.js';
import type { ChangeTicketTags } from '../../ticketing/application/change-ticket-tags.js';
import type { ChangeTicketTopic } from '../../ticketing/application/change-ticket-topic.js';
import type { TicketDataReader } from '../../ticketing/application/ports/ticket-data.reader.js';
import type { TransitionTicket } from '../../ticketing/application/transition-ticket.js';
import { MCP_EDIT_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpContentAccess } from './mcp-content-access.js';
import type { McpActionRefusal, McpTicketAction } from './mcp-ticket-action.js';
import type { McpTicketOptionsCatalog } from './ports/mcp-ticket-options-catalog.js';

/** The OAuth scopes of `update_ticket`: its own one (ADR-0156 §7). */
export const UPDATE_TICKET_SCOPES: readonly string[] = [MCP_EDIT_SCOPE];

/** What the assistant asks to change: the arguments of the tool but the ticket, which the call names by its number. */
export type McpUpdateTicketQuery = Omit<UpdateTicketToolArguments, 'ticket'>;

/** The change that was refused, with the closed reason: facts only, never a value or a name. */
export interface McpRefusedChange {
  readonly change: McpTicketChange;
  readonly reason: McpTicketChangeRefusal;
}

/** What `update_ticket` tells of one call: the changes that took effect, in the order they were applied, and the change that was refused, if any. Nothing is rolled back. */
export interface McpUpdateTicketView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly applied: readonly McpTicketChange[];
  readonly refused: McpRefusedChange | null;
}

export interface McpUpdateTicketDeps {
  readonly action: Pick<McpTicketAction, 'run' | 'listedFor'>;
  readonly catalog: Pick<McpTicketOptionsCatalog, 'statusCategoryOf'>;
  readonly access: Pick<McpContentAccess, 'kindsFor'>;
  readonly data: Pick<TicketDataReader, 'catalogOf'>;
  readonly priority: Pick<ChangeTicketPriority, 'execute'>;
  readonly topic: Pick<ChangeTicketTopic, 'execute'>;
  readonly assign: Pick<AssignTicket, 'execute'>;
  readonly tags: Pick<ChangeTicketTags, 'execute'>;
  readonly fields: Pick<ChangeTicketCustomFields, 'execute'>;
  /** `TransitionTicket`, the use case of the change by hand: the workflow decides, the way the panel's own change does. */
  readonly transition: Pick<TransitionTicket, 'execute'>;
  readonly logger: AppLogger;
  /** Marks the active trace as failed: a fault the call survives (it kept what it applied) still reaches the alerting of a server fault. */
  readonly markFault?: () => void;
}

/** The codes of the refusals of the use cases a change can meet, by what the assistant may be told of them (no detail): the rest is `unavailable`. */
const NOT_FOUND: ReadonlySet<string> = new Set(['TICKET_NOT_FOUND']);
const NOT_ALLOWED: ReadonlySet<string> = new Set(['PRIORITY_CHANGE_NOT_ALLOWED', 'TOPIC_CHANGE_NOT_ALLOWED', 'ASSIGNMENT_NOT_ALLOWED', 'TAG_CHANGE_NOT_ALLOWED', 'CUSTOM_FIELDS_CHANGE_NOT_ALLOWED', 'TRANSITION_NOT_ALLOWED']);
const NOT_AVAILABLE: ReadonlySet<string> = new Set(['INVALID_TICKET_DATA', 'TOPIC_NOT_AVAILABLE', 'ASSIGNEE_NOT_IN_PRODUCT', 'TAG_NOT_AVAILABLE', 'TICKET_TAG_LIMIT_REACHED', 'CUSTOM_FIELD_NOT_AVAILABLE', 'CUSTOM_FIELD_INVALID', 'INVALID_TRANSITION']);
const BLOCKED: ReadonlySet<string> = new Set(['TICKET_NOT_MODIFIABLE', 'TRANSITION_VALIDATION_FAILED', 'TICKET_HAS_OPEN_DEPENDENCIES']);

const reasonOf = (code: string): McpTicketChangeRefusal => (NOT_FOUND.has(code) ? 'not_found' : NOT_ALLOWED.has(code) ? 'not_allowed' : NOT_AVAILABLE.has(code) ? 'not_available' : BLOCKED.has(code) ? 'blocked' : 'unavailable');

/** One change to apply: what changed, and the use case that applies it as the agent. `true` when it took effect, `false` when the ticket already was so. */
interface Step {
  readonly change: McpTicketChange;
  run(): Promise<Result<boolean, DomainError>>;
}

/**
 * ADR-0156 §3, `update_ticket`: a status, topic, assignee, priority, tags and fields in one call, each through the use case the panel calls, as the agent of the call
 * (golden rules 3 and 9), behind the pipeline of the group «Editar el ticket» (`McpTicketAction`: Slackbot, `mcp:edit`, the client's key, the ticket as the agent, the
 * product's key and the limit, one unit per call). The one rule the panel does not have: the tool never moves a ticket to a `CLOSED`-category status (golden rule 5:
 * judged by category). Tags and fields also need the ticket data permission of ADR-0104 (client and product), and only the active fields shared with integrations,
 * never a file field (ADR-0143: files go through their own use case). What is already known to fail is refused BEFORE any change is made, so a call that cannot succeed
 * leaves the ticket as it was; after that the order is priority, topic, assignee, tags, fields and, last because the workflow may ask for fields before it resolves,
 * the status. It stops at the first refusal and says what was applied and which change was refused, with a closed reason; nothing is rolled back (each use case is its
 * own transaction). The unit of the limit is kept only when at least one change took effect. It logs ids and closed codes, never a value.
 */
export class McpUpdateTicket {
  constructor(private readonly deps: McpUpdateTicketDeps) {}

  async execute(query: McpCaller & { readonly number: string } & McpUpdateTicketQuery): Promise<Result<McpUpdateTicketView, McpActionRefusal>> {
    return this.deps.action.run({ group: 'editTicket', scope: MCP_EDIT_SCOPE }, query, async ({ actor, client, ticket }) => {
      const base = { actor, ticketId: ticket.id };
      const view = (applied: readonly McpTicketChange[], refused: McpRefusedChange | null): McpUpdateTicketView => ({ ticketId: ticket.id, productId: ticket.productId, number: ticket.number, applied, refused });
      const log = { tenantId: actor.tenantId, agentId: actor.agentId, ticketId: ticket.id, client };

      // UUID text is case insensitive: every id the tool compares itself is canonical first, as the use cases do (`canonicalUuid`).
      const target = query.statusId === undefined ? undefined : (canonicalUuid(query.statusId) ?? query.statusId);
      const changesStatus = target !== undefined && target !== (canonicalUuid(ticket.statusId) ?? ticket.statusId);
      const known = await this.refusedBeforehand(query, ticket.productId, client, actor, changesStatus ? target : undefined, log);
      if (known !== null) return { value: view([], known), applied: false };

      const steps: Step[] = [];
      if (query.priority !== undefined) {
        const { priority } = query;
        steps.push({ change: 'priority', run: async () => (await this.deps.priority.execute({ ...base, priority })).map((done) => done.changed) });
      }
      if (query.topicId !== undefined) {
        const { topicId } = query;
        steps.push({ change: 'topic', run: async () => (await this.deps.topic.execute({ ...base, topicId })).map((done) => done.changed) });
      }
      if (query.assigneeId !== undefined) {
        const { assigneeId } = query;
        steps.push({ change: 'assignee', run: async () => (await this.deps.assign.execute({ ...base, assigneeId })).map((done) => done.changed) });
      }
      if (query.tags !== undefined) {
        const { add = [], remove = [] } = query.tags;
        steps.push({ change: 'tags', run: async () => (await this.deps.tags.execute({ ...base, add, remove })).map((done) => done.changed) });
      }
      if (query.fields !== undefined) {
        const values = query.fields;
        steps.push({ change: 'fields', run: async () => (await this.deps.fields.execute({ ...base, values })).map((done) => done.changed) });
      }
      if (changesStatus) {
        const toStatusId = target;
        steps.push({ change: 'status', run: async () => (await this.deps.transition.execute({ ...base, toStatusId })).map(() => true) });
      }

      const applied: McpTicketChange[] = [];
      for (const step of steps) {
        let outcome: Result<boolean, DomainError>;
        try {
          outcome = await step.run();
        } catch (failure) {
          if (applied.length === 0) throw failure; // nothing was changed: the pipeline gives the unit back and the fault reaches the operator
          // A fault after a partial application: the answer keeps what was applied, but the fault is a server fault, so it reaches the same alerting as any other.
          this.deps.logger.error('mcp_tool_failed', { ...log, tool: 'update_ticket', outcome: 'error', change: step.change, errorName: failure instanceof Error ? failure.name : 'Unknown' });
          this.deps.markFault?.();
          return { value: view(applied, { change: step.change, reason: 'unavailable' }), applied: true };
        }
        if (outcome.isErr()) {
          const { code } = outcome.unwrapErr();
          const reason = reasonOf(code);
          if (reason === 'unavailable') this.deps.logger.warn('mcp_update_ticket_refused', { ...log, change: step.change, code });
          return { value: view(applied, { change: step.change, reason }), applied: applied.length > 0 };
        }
        if (outcome.unwrap()) applied.push(step.change);
      }
      return { value: view(applied, null), applied: applied.length > 0 };
    });
  }

  /** ADR-0156 §3: listed with the keys of the group «Editar el ticket»; never to Slackbot. */
  listedFor(caller: McpCaller): Promise<boolean> {
    return this.deps.action.listedFor({ group: 'editTicket' }, caller);
  }

  /**
   * What the tool itself refuses, known before any use case runs, in the order changes are applied: the ticket data permission for tags and fields, a field that is not
   * one of the active fields shared with integrations (a file field included), and a status of the `CLOSED` category. A status the catalog does not know is refused too (fail closed), and a status the ticket already is in is not a change.
   */
  private async refusedBeforehand(query: McpUpdateTicketQuery, productId: string, client: McpCaller['client'], actor: McpCaller['actor'], statusId: string | undefined, log: Record<string, string>): Promise<McpRefusedChange | null> {
    const needsTicketData = query.tags !== undefined || query.fields !== undefined;
    if (needsTicketData && !(await this.deps.access.kindsFor(client, productId)).includes('ticketData')) return { change: query.tags !== undefined ? 'tags' : 'fields', reason: 'data_not_allowed' };
    if (query.fields !== undefined) {
      const shared = new Set((await this.deps.data.catalogOf(productId)).fields.filter((field) => !field.archived && field.type !== 'FILE').map((field) => field.key));
      if (!Object.keys(query.fields).every((key) => shared.has(key))) return { change: 'fields', reason: 'not_available' };
    }
    if (statusId !== undefined) {
      // Fails closed: a status whose category cannot be told (unknown to the product, or the catalog unreadable) is never let through to a workflow edge.
      let category: Awaited<ReturnType<McpTicketOptionsCatalog['statusCategoryOf']>>;
      try {
        category = await this.deps.catalog.statusCategoryOf(actor, productId, statusId);
      } catch (failure) {
        this.deps.logger.error('mcp_tool_failed', { ...log, tool: 'update_ticket', outcome: 'error', errorName: failure instanceof Error ? failure.name : 'Unknown' });
        this.deps.markFault?.();
        return { change: 'status', reason: 'unavailable' };
      }
      if (category.isNone()) return { change: 'status', reason: 'not_available' };
      if (category.unwrap() === StatusCategory.CLOSED) return { change: 'status', reason: 'closed_status' };
    }
    return null;
  }
}
