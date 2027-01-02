import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import { None, Some } from './result.js';
import type { Option } from './result.js';
import type { TenantId } from './tenant-id.js';

/** The roles of a product, from the least to the most privileged. VIEWER (ADR-0121, «Lector») only reads; every write needs at least AGENT. */
export const ProductRole = {
  VIEWER: 'VIEWER',
  AGENT: 'AGENT',
  SUPERVISOR: 'SUPERVISOR',
  PRODUCT_ADMIN: 'PRODUCT_ADMIN',
} as const;
export type ProductRole = (typeof ProductRole)[keyof typeof ProductRole];

export function isProductRole(value: string): value is ProductRole {
  return Object.values<string>(ProductRole).includes(value);
}

/**
 * ADR-0121: the roles of a product that work tickets, from the least to the most privileged: every role but the read-only VIEWER. A setting that names who
 * changes something (a workflow edge's least role) or a setting the ADR does not open to the Lector (the time in status report) takes only these.
 */
export const WORKING_PRODUCT_ROLES = [ProductRole.AGENT, ProductRole.SUPERVISOR, ProductRole.PRODUCT_ADMIN] as const satisfies readonly ProductRole[];
export type WorkingProductRole = (typeof WORKING_PRODUCT_ROLES)[number];

export function isWorkingProductRole(value: string): value is WorkingProductRole {
  return (WORKING_PRODUCT_ROLES as readonly string[]).includes(value);
}

/**
 * The closed catalog of API key scopes (auth-and-identity). A key can only carry these: `analytics:read` is
 * aggregates without ticket content, the ticket scopes are for a product's own backend. Frozen, so nothing
 * widens it at runtime.
 */
export const SCOPES: readonly ['tickets:create', 'tickets:read', 'analytics:read'] = Object.freeze(['tickets:create', 'tickets:read', 'analytics:read'] as const);
export type Scope = (typeof SCOPES)[number];

export const isScope = (value: string): value is Scope => (SCOPES as readonly string[]).includes(value);

export interface ProductMembership {
  readonly productId: string;
  readonly role: ProductRole;
}

/** ADR-0170 §9: the roles of the academy («Dojo») in a product. EDITOR includes what AUTHOR may; a Desk PRODUCT_ADMIN administers both applications. */
export const KnowledgeRole = { AUTHOR: 'AUTHOR', EDITOR: 'EDITOR' } as const;
export type KnowledgeRole = (typeof KnowledgeRole)[keyof typeof KnowledgeRole];

export interface KnowledgeMembership {
  readonly productId: string;
  readonly role: KnowledgeRole;
}

/** What every customer actor holds, whichever widget it came through (ADR-0023, ADR-0116 §2). */
interface ContactRefBase {
  readonly type: 'CONTACT';
  readonly tenantId: TenantId;
  readonly contactId: string;
  readonly companyScope: boolean;
}

/** A customer of a product's widget (`product-key`): scoped to that product. */
export interface ProductContactRef extends ContactRefBase {
  readonly productId: string;
}

/**
 * ADR-0116 §2: a customer of a group's widget (`group-key`): scoped to the group, never to one product (the ticket's product comes from the alias the customer
 * chooses). It has no `productId` on purpose, so every read of a customer's product has to say what a group's customer gets.
 */
export interface GroupContactRef extends ContactRefBase {
  readonly groupId: string;
  /**
   * ADR-0116 §9: the products that are members of the group at the time of the request, which the use cases that read the customer's tickets resolve from Tasuke
   * (never from the token). Absent: not read, and the customer reaches only the tickets that entered through the group.
   */
  readonly memberProductIds?: readonly string[];
}

/**
 * Every authentication path ends in one of these (ADR-0017); never built from token claims. Every variant, SYSTEM too, acts inside one tenant
 * (ADR-0030): the guard that authenticated it, or the event or seeder that started the work, says which.
 */
export type ActorRef =
  | {
      readonly type: 'AGENT';
      readonly tenantId: TenantId;
      readonly agentId: string;
      /** The administrator of the organization (ADR-0030 section 4, `TENANT_ADMIN`; ADR-0017 called it PLATFORM_ADMIN): a flag of the agent, not a product role. */
      readonly tenantAdmin: boolean;
      readonly memberships: ReadonlyArray<ProductMembership>;
      /**
       * ADR-0170 §9: the roles in Dojo, apart from `memberships` because any role there lets the agent read the product's tickets. Absent: none. Read it with
       * `knowledgeRoleIn`; no policy of Desk looks at it.
       */
      readonly knowledgeMemberships?: ReadonlyArray<KnowledgeMembership>;
      /**
       * ADR-0173 §9: the role «Publicador» of Shirase. It belongs to the organization, not to a product, and opens no ticket, contact or configuration. Absent: not
       * held. Read it with `mayPublishBulletins`; no policy of Desk or Dojo looks at it.
       */
      readonly bulletinPublisher?: boolean;
      /**
       * ADR-0191 §2: the permission «Responsable de privacidad», of the organization. It opens the requests about personal data and nothing else: no inbox, no ticket.
       * Absent: not held, whoever administers the organization included. Read it with `isPrivacyOfficer`.
       */
      readonly privacyOfficer?: boolean;
      readonly teamIds: readonly string[];
      /**
       * ADR-0131 §1: present only when the agent came through a personal access token (then `tenantAdmin` is always false). Absent for the panel session and the token
       * exchange. The policies that a token must not pass (creating, listing or revoking tokens, ADR-0131 §5) refuse an actor that carries it.
       */
      readonly credential?: 'PERSONAL_ACCESS_TOKEN';
      /**
       * ADR-0156 §11: the AI assistant the agent acts through, set only by the OAuth MCP gate from the client of the stored grant (never from a request, a body or a
       * token claim). Absent for the panel, a personal access token, an API key and the Slackbot gate. The agent stays the author; this only marks the fact.
       */
      readonly viaMcpClient?: McpOAuthClientId;
    }
  | ProductContactRef
  | GroupContactRef
  | {
      readonly type: 'SERVICE';
      readonly tenantId: TenantId;
      readonly productId: string;
      readonly apiKeyId: string;
      readonly scopes: readonly Scope[];
    }
  /**
   * ADR-0085 §5: a rule of a product acting on a ticket. It identifies the rule (golden rule 3) and reaches no further than the rule's product; it holds no
   * role and is in no team, so it is never an agent: each policy that lets it act says so explicitly.
   */
  | { readonly type: 'AUTOMATION'; readonly tenantId: TenantId; readonly productId: string; readonly ruleId: string }
  /**
   * ADR-0126 §1: an integration's connection acting on a ticket of the product linked to it (`connectionId`: the organization's Linear connection, ADR-0124
   * §1). Built only inside the integration's context from its connection and its product link, never from a webhook's data. Like an AUTOMATION it holds no
   * role and is in no team, so it is never an agent: each policy that lets it act says so explicitly (today only `TransitionTicket` and `AddInternalNote`).
   * Another integration needs its own ADR saying what it may do.
   */
  | { readonly type: 'INTEGRATION'; readonly tenantId: TenantId; readonly integration: 'LINEAR'; readonly productId: string; readonly connectionId: string }
  /**
   * ADR-0173 §6: a monitoring tool of the organization (`connectionId`: its connection), known by its key. It belongs to no product, so it reaches no ticket: it only sends
   * signals, and it never publishes nor closes a bulletin.
   */
  | { readonly type: 'INTEGRATION'; readonly tenantId: TenantId; readonly integration: 'MONITORING'; readonly connectionId: string }
  | { readonly type: 'SYSTEM'; readonly tenantId: TenantId; readonly reason: string }; // scheduler, fixed behaviors

const ROLE_RANK = {
  VIEWER: 0,
  AGENT: 1,
  SUPERVISOR: 2,
  PRODUCT_ADMIN: 3,
} as const satisfies Record<ProductRole, number>;

export function hasAtLeast(role: ProductRole, required: ProductRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

export function roleIn(
  actor: Extract<ActorRef, { type: 'AGENT' }>,
  productId: string,
): Option<ProductRole> {
  const membership = actor.memberships.find((m) => m.productId === productId);
  return membership ? Some(membership.role) : None;
}

/** ADR-0170 §9: the role the agent holds in Dojo for the product. Never a Desk role, and `roleIn` never answers it. */
export function knowledgeRoleIn(actor: Extract<ActorRef, { type: 'AGENT' }>, productId: string): Option<KnowledgeRole> {
  const membership = actor.knowledgeMemberships?.find((m) => m.productId === productId);
  return membership ? Some(membership.role) : None;
}

/** ADR-0116 §2: whether a customer actor came through a group's widget. */
export function isGroupContact(actor: ProductContactRef | GroupContactRef): actor is GroupContactRef {
  return 'groupId' in actor;
}

/** ADR-0030: whether the actor is the administrator of its organization. Only an agent can be; the mark adds no product role (ADR-0017). */
export function isTenantAdmin(actor: ActorRef): boolean {
  return actor.type === 'AGENT' && actor.tenantAdmin;
}

/** ADR-0191 §2: whether the actor attends the requests about personal data. Administering the organization does not include it. */
export function isPrivacyOfficer(actor: ActorRef): boolean {
  return actor.type === 'AGENT' && actor.privacyOfficer === true;
}

/**
 * The same agent without that permission (ADR-0191 §5). It reads the data that are frozen in the panel alone: who acts from Slack, for an assistant or later, in a task, never does.
 */
export function outsideThePanel(agent: Extract<ActorRef, { type: 'AGENT' }>): Extract<ActorRef, { type: 'AGENT' }> {
  const { privacyOfficer, ...rest } = agent;
  return privacyOfficer === undefined ? agent : rest;
}

/** ADR-0173 §9: whether the actor may publish bulletins: it holds the role «Publicador», or administers the organization. */
export function mayPublishBulletins(actor: ActorRef): boolean {
  return actor.type === 'AGENT' && (actor.tenantAdmin || actor.bulletinPublisher === true);
}

/** ADR-0131 §1: whether the actor is an agent that came through a personal access token. */
export function isPersonalAccessTokenActor(actor: ActorRef): boolean {
  return actor.type === 'AGENT' && actor.credential === 'PERSONAL_ACCESS_TOKEN';
}

/**
 * What events and audit entries keep of an actor: its kind and an id, never a name or an e-mail. An INTEGRATION keeps its connection's id; the product of Linear's is
 * the entry's own `productId`.
 */
export interface ActorSummary {
  readonly type: ActorRef['type'];
  readonly id: string;
  /** ADR-0156 §11: the OAuth MCP client an agent acted through; only on an AGENT, only when there was one. */
  readonly viaMcpClient?: McpOAuthClientId;
}

export function actorSummary(actor: ActorRef): ActorSummary {
  switch (actor.type) {
    case 'AGENT':
      return { type: 'AGENT', id: actor.agentId, ...(actor.viaMcpClient === undefined ? {} : { viaMcpClient: actor.viaMcpClient }) };
    case 'CONTACT':
      return { type: 'CONTACT', id: actor.contactId };
    case 'SERVICE':
      return { type: 'SERVICE', id: actor.apiKeyId };
    case 'AUTOMATION':
      return { type: 'AUTOMATION', id: actor.ruleId };
    case 'INTEGRATION':
      return { type: 'INTEGRATION', id: actor.connectionId }; // ADR-0126 §3: the product is the event's own
    case 'SYSTEM':
      return { type: 'SYSTEM', id: actor.reason };
  }
}
