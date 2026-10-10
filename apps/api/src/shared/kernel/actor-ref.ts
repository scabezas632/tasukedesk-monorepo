import { None, Some } from './result.js';
import type { Option } from './result.js';
import type { TenantId } from './tenant-id.js';

export const ProductRole = {
  AGENT: 'AGENT',
  SUPERVISOR: 'SUPERVISOR',
  PRODUCT_ADMIN: 'PRODUCT_ADMIN',
} as const;
export type ProductRole = (typeof ProductRole)[keyof typeof ProductRole];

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

/**
 * The administrator of the organization (ADR-0030 section 4, `TENANT_ADMIN`; ADR-0017 called it PLATFORM_ADMIN): a flag of the agent inside its
 * tenant, not a product role. The second branch is transitional while the code moves to the new name; read it through `isTenantAdmin` only.
 */
type TenantAdminMark =
  | { readonly tenantAdmin: boolean; readonly platformAdmin?: never }
  | { /** @deprecated being renamed to `tenantAdmin` (ADR-0030). */ readonly platformAdmin: boolean; readonly tenantAdmin?: never };

/**
 * Every authentication path ends in one of these (ADR-0017); never built from token claims. Every variant, SYSTEM too, acts inside one tenant
 * (ADR-0030): the guard that authenticated it, or the event or seeder that started the work, says which.
 */
export type ActorRef =
  | ({
      readonly type: 'AGENT';
      readonly tenantId: TenantId;
      readonly agentId: string;
      readonly memberships: ReadonlyArray<ProductMembership>;
      readonly teamIds: readonly string[];
    } & TenantAdminMark)
  | {
      readonly type: 'CONTACT';
      readonly tenantId: TenantId;
      readonly contactId: string;
      readonly productId: string;
      readonly companyScope: boolean;
    }
  | {
      readonly type: 'SERVICE';
      readonly tenantId: TenantId;
      readonly productId: string;
      readonly apiKeyId: string;
      readonly scopes: readonly Scope[];
    }
  | { readonly type: 'SYSTEM'; readonly tenantId: TenantId; readonly reason: string }; // scheduler, automations

const ROLE_RANK = {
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

/** ADR-0030: whether the actor is the administrator of its organization. Only an agent can be; the mark adds no product role (ADR-0017). */
export function isTenantAdmin(actor: ActorRef): boolean {
  return actor.type === 'AGENT' && (actor.tenantAdmin ?? actor.platformAdmin ?? false);
}

/** What events and audit entries keep of an actor: its kind and an id, never a name or an e-mail. */
export interface ActorSummary {
  readonly type: ActorRef['type'];
  readonly id: string;
}

export function actorSummary(actor: ActorRef): ActorSummary {
  switch (actor.type) {
    case 'AGENT':
      return { type: 'AGENT', id: actor.agentId };
    case 'CONTACT':
      return { type: 'CONTACT', id: actor.contactId };
    case 'SERVICE':
      return { type: 'SERVICE', id: actor.apiKeyId };
    case 'SYSTEM':
      return { type: 'SYSTEM', id: actor.reason };
  }
}
