import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';

/** One enabled MCP client of `installation.mcp-clients-configured`: its id and its content flags, nothing else (ADR-0104 §7). */
export type AuditMcpClientFact = Readonly<Record<string, string | boolean>>;

/** A scalar, a set of ids (see `ID_SET_KEYS`) or the MCP clients of one event (see `MCP_CLIENTS_KEY`): never a list of anything else. */
export type AuditFact = string | number | boolean | null | readonly string[] | readonly AuditMcpClientFact[];

/**
 * One line of the audit trail: evidence that an event happened. Append-only: nothing updates or deletes it.
 * It holds ids and facts only, never message bodies or customer e-mail/phone (ADR-0021, golden rule 7).
 */
export interface AuditEntry {
  /** The event id: it is also the key of the entry, so appending twice is a no-op. */
  readonly eventId: string;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateVersion: number;
  /** The tenant of the event (ADR-0030): the trail of one organization is never read by another. */
  readonly tenantId: TenantId;
  readonly productId: string | null;
  readonly actor: ActorSummary;
  readonly occurredAt: Date;
  readonly correlationId: string;
  /** Facts of the event payload (ids, previous and new state, a set of ids). */
  readonly facts: Readonly<Record<string, AuditFact>>;
}

/**
 * Allowlist, not denylist (golden rule 7): a key is audited only when it is an id (`id`, or camelCase ending in
 * `Id`: `ticketId`, `contextId`) or one of the state facts below. Everything else is dropped, however it is
 * spelled, so a payload that carries personal data by mistake (`customeremail`, `e_mail`, `notes`) does not
 * reach the audit trail, and a harmless key such as `contextId` is not lost to a substring match.
 * Adding a key here is a privacy decision: it needs a review, and the contract of the event must never put
 * personal data under it. `ID_SET_KEYS` and `NAME_SET_KEYS` are the only lists that enter (ADR-0091 §7: which tags a
 * company was left with; ADR-0102 §7.2: which preferences an agent changed), and only when every value is a canonical id or,
 * for a set of names, a camelCase identifier (a key, never its value); a list that holds anything else is dropped whole.
 * The one other list is `clients` of `installation.mcp-clients-configured` (decided 2026-11-25): of each client, its id and its content flags, nothing else.
 */
const ID_KEY = /^(?:id|[a-z][A-Za-z0-9]*Id)$/;
/** `fieldType`, `fill` and `trust`: closed sets of the custom field events (ADR-0118 §2), bounded by every contract that declares them (audit-contract-keys.spec.ts). */
const STATE_KEYS: ReadonlySet<string> = new Set(['from', 'to', 'status', 'statusCategory', 'count', 'visibility', 'priority', 'source', 'role', 'provider', 'platformAdmin', 'level', 'prefix', 'domain', 'reason', 'originKind', 'enabled', 'avatarVersion', 'removedBy', 'renamedBy', 'fieldType', 'fill', 'trust']);
/** Second line of defense on values: nothing that looks like an e-mail address, under any key. */
const EMAIL_LIKE = /\S@\S/;
/** `fromStatusIds` and `toStatusIds` (ADR-0142 §6): the statuses a pass of tickets to the current workflow maps, in pairs by position; their contract bounds both to ids. */
/** `widgetIds` (ADR-0173 §9): the products and product groups whose widgets see a group or a component of Shirase now. */
/** `productIds` (ADR-0192 §8): the products a report dashboard of the organization is over; its contract bounds it to ids. */
const ID_SET_KEYS: ReadonlySet<string> = new Set(['tagIds', 'fromStatusIds', 'toStatusIds', 'widgetIds', 'productIds']);
/** Sets of names of fields (ADR-0102 §7.2: the preference keys that changed), never of values. */
const NAME_SET_KEYS: ReadonlySet<string> = new Set(['keys']);
const FIELD_NAME = /^[a-z][A-Za-z0-9]{0,63}$/;

/**
 * Keys audited only on the events of one context, because another context declares the same name with a different bound
 * (`identity.identity-provider-client-key-*` carry a `kid` that is only length-bounded). ADR-0103 §7, decided 2026-11-09:
 * the `mcp.*` trail shows which client a grant is for (a closed enum) and the public id of a rotated key (a pattern);
 * the scopes and `signsFrom` stay out.
 */
const KEYS_BY_EVENT_PREFIX: ReadonlyArray<readonly [prefix: string, keys: ReadonlySet<string>]> = [
  ['mcp.', new Set(['client', 'kid'])],
  // ADR-0120 §6: an organization field's events and an adoption carry its key, which their contracts bound to the key pattern; a ticket's `key` stays out.
  ['products.organization-custom-field-', new Set(['key'])],
  ['products.custom-field-adopted', new Set(['key'])],
  // ADR-0120 §5-§6: a unification is audited with how many documents of each kind it rewrote; its contracts bound them to whole numbers.
  ['products.organization-custom-field-unification-', new Set(['tickets', 'topicRules', 'conditions', 'automationRules'])],
  // ADR-0124 §3: a product's Linear link is audited with what a comment from Linear becomes; its contracts bound it to a closed enum.
  ['linear.product-link', new Set(['commentMode'])],
  // ADR-0192 §4: a report dashboard is audited with the least role that sees it; its contract bounds it to the roles of a product.
  ['analytics.report-dashboard-', new Set(['minimumRole'])],
  ['analytics.organization-report-dashboard-', new Set(['minimumRole'])],
  // ADR-0170 §3: which publication of an article it is, a whole number, and the day of its next review; a ticket's `number` stays out.
  ['knowledge.article-', new Set(['number', 'reviewOn'])],
  // ADR-0170 §6: which exam it is now, a whole number.
  ['knowledge.exam-changed', new Set(['number'])],
  // ADR-0191 §8: what was asked about personal data, its `PRI-` number, how the identity was checked, how many contacts and addresses they have, how many tickets it reached and the service where its copies were erased (§7); never who asked.
  ['privacy.request-', new Set(['kind', 'number', 'identityCheck', 'contacts', 'addresses', 'tickets', 'goingOn', 'destination'])],
  // ADR-0191 §7: what could not be removed outside of expired tickets: where and how many copies.
  ['privacy.expired-copies-', new Set(['destination', 'copies'])],
  // ADR-0191 §6: how long data is kept, and how many tickets it reached when it was saved; whole numbers.
  ['privacy.retention-configured', new Set(['ticketMonths', 'auditMonths', 'tickets'])],
  ['privacy.product-retention-configured', new Set(['ticketMonths'])],
  ['privacy.retention-applied', new Set(['kind', 'deleted'])],
];
/**
 * Product owner decision 2026-11-25 (ADR-0104 §7): the trail shows which kinds of ticket content were turned on or off. The flags are booleans, opened only on
 * the exact event that declares them; `clients` keeps, of each enabled client, its id and those same flags (`mcpClientFactsOf`).
 */
const MCP_CONTENT_FLAGS: ReadonlySet<string> = new Set(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments']);
/** ADR-0124 §4: the two switches of what a product sends to Linear. */
const LINEAR_CONTENT_FLAGS: ReadonlySet<string> = new Set(['publicMessages', 'internalNotes']);
/** ADR-0153 §5, ADR-0156 §8: the actions of an MCP client as the agent, each a switch of a product and a flag of a client: `reply` and the four groups. */
const MCP_ACTION_FLAGS: ReadonlySet<string> = new Set(['reply', 'editTicket', 'internalNote', 'escalate', 'linearIssue']);
/** What the trail keeps of each client entry besides its id: the five content flags (ADR-0104 §7, ADR-0157 §1) and the five action flags (ADR-0153 §5, ADR-0156 §8). */
const MCP_CLIENT_FLAGS: readonly string[] = [...MCP_CONTENT_FLAGS, ...MCP_ACTION_FLAGS];
const MCP_CLIENTS_KEY = 'clients';
const MCP_CLIENTS_CONFIGURED = 'installation.mcp-clients-configured';
/** The switches opened on their own event only: booleans, and nothing else is kept under them (a broken payload never leaves a text in the trail). */
const BOOLEAN_KEYS_BY_EVENT_TYPE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['products.mcp-content-configured', MCP_CONTENT_FLAGS],
  ['installation.mcp-content-delegation-configured', new Set(['productAdminsMayConfigure'])],
  // ADR-0153 §5: the trail shows whether replying from an MCP client is on for a product, and whether product administrators may decide it.
  ['products.mcp-actions-configured', MCP_ACTION_FLAGS],
  ['installation.mcp-actions-delegation-configured', new Set(['productAdminsMayConfigure'])],
  // ADR-0124 §4, as ADR-0104 §7: the trail shows which of Tasuke's text a product sends to Linear, on the events of its link.
  ['linear.product-linked', LINEAR_CONTENT_FLAGS],
  ['linear.product-link-changed', LINEAR_CONTENT_FLAGS],
  // ADR-0170 §4, §7, §10: whether the widget of a product offers its articles before a ticket, whether its certificates may be public, and whether a company sees the progress of its people.
  ['knowledge.settings-changed', new Set(['suggestsArticles', 'sharesCertificates', 'showsCompanyProgress'])],
  // ADR-0176 §1: whether a portal of the academy is on.
  ['knowledge.academy-portal-changed', new Set(['on'])],
]);
/** ADR-0153 §7: the hourly reply limit, a whole number, opened on its own event only (a text under it, a broken payload, never enters the trail). */
const MCP_REPLY_LIMIT_CONFIGURED = 'installation.mcp-reply-limit-configured';
const MCP_REPLY_LIMIT_KEY = 'perHour';
/** ADR-0156 §10: the hourly limit of modifications, the same way: a whole number on its own event only. */
const MCP_ACTION_LIMIT_CONFIGURED = 'installation.mcp-action-limit-configured';
/** ADR-0191 §5, §8: what was corrected of a person, by the closed names of its contract, opened on its own event only; never what it says now nor what it said. */
const PERSON_CORRECTED = 'privacy.request-corrected';
const CORRECTED_FIELDS_KEY = 'fields';
const CORRECTED_FIELDS: ReadonlySet<unknown> = new Set(['NAME', 'EMAIL']);
const KEYS_BY_EVENT_TYPE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ...BOOLEAN_KEYS_BY_EVENT_TYPE,
  [MCP_CLIENTS_CONFIGURED, new Set([MCP_CLIENTS_KEY])],
  [MCP_REPLY_LIMIT_CONFIGURED, new Set([MCP_REPLY_LIMIT_KEY])],
  [MCP_ACTION_LIMIT_CONFIGURED, new Set([MCP_REPLY_LIMIT_KEY])],
  [PERSON_CORRECTED, new Set([CORRECTED_FIELDS_KEY])],
]);
const MCP_CLIENT_ID = /^[a-z][a-z0-9-]{0,31}$/;

const isEventScopedKey = (key: string, eventType: string | undefined): boolean =>
  eventType !== undefined && (KEYS_BY_EVENT_PREFIX.some(([prefix, keys]) => eventType.startsWith(prefix) && keys.has(key)) || KEYS_BY_EVENT_TYPE.get(eventType)?.has(key) === true);

/** Of each entry, the client id and its boolean content flags; `undefined` (the list is dropped whole) when an entry has no such client id or a flag that is not a boolean. */
function mcpClientFactsOf(value: unknown): AuditMcpClientFact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const clients: AuditMcpClientFact[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined;
    const { client } = entry as Record<string, unknown>;
    if (typeof client !== 'string' || !MCP_CLIENT_ID.test(client)) return undefined;
    const fact: Record<string, string | boolean> = { client };
    for (const flag of MCP_CLIENT_FLAGS) {
      const on = (entry as Record<string, unknown>)[flag];
      if (on === undefined) continue;
      if (typeof on !== 'boolean') return undefined;
      fact[flag] = on;
    }
    clients.push(fact);
  }
  return clients;
}

const isIdSet = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((item) => typeof item === 'string' && isCanonicalUuid(item));
const isNameSet = (value: unknown): value is readonly string[] => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && FIELD_NAME.test(item));

/** Whether the trail keeps `key`; `eventType` opens the keys scoped to its context (`KEYS_BY_EVENT_PREFIX`), and without it they stay closed. */
export const isAuditedKey = (key: string, eventType?: string): boolean =>
  STATE_KEYS.has(key) || ID_SET_KEYS.has(key) || NAME_SET_KEYS.has(key) || ID_KEY.test(key) || isEventScopedKey(key, eventType);

/** Reduces an event payload to the facts whose key is on the allowlist (for `eventType`): scalars, the sets of ids of `ID_SET_KEYS`, the sets of names of `NAME_SET_KEYS` and the MCP clients of `installation.mcp-clients-configured`. */
export function factsOf(payload: Readonly<Record<string, unknown>>, eventType?: string): Record<string, AuditFact> {
  const facts: Record<string, AuditFact> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!isAuditedKey(key, eventType)) continue;
    if (ID_SET_KEYS.has(key)) {
      if (isIdSet(value)) facts[key] = [...value];
      continue;
    }
    if (NAME_SET_KEYS.has(key)) {
      if (isNameSet(value)) facts[key] = [...value];
      continue;
    }
    if (eventType !== undefined && BOOLEAN_KEYS_BY_EVENT_TYPE.get(eventType)?.has(key) === true) {
      if (typeof value === 'boolean') facts[key] = value;
      continue;
    }
    if (key === MCP_REPLY_LIMIT_KEY && (eventType === MCP_REPLY_LIMIT_CONFIGURED || eventType === MCP_ACTION_LIMIT_CONFIGURED)) {
      if (typeof value === 'number' && Number.isInteger(value)) facts[key] = value;
      continue;
    }
    if (key === CORRECTED_FIELDS_KEY && eventType === PERSON_CORRECTED) {
      if (Array.isArray(value) && value.every((field) => CORRECTED_FIELDS.has(field))) facts[key] = [...(value as string[])];
      continue;
    }
    if (key === MCP_CLIENTS_KEY && eventType === MCP_CLIENTS_CONFIGURED) {
      const clients = mcpClientFactsOf(value);
      if (clients !== undefined) facts[key] = clients;
      continue;
    }
    if (typeof value === 'string' && !EMAIL_LIKE.test(value)) facts[key] = value;
    else if (value === null || typeof value === 'boolean') facts[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) facts[key] = value;
  }
  return facts;
}
