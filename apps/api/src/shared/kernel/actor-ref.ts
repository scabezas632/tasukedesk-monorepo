import { None, Some } from './result.js';
import type { Option } from './result.js';

export const ProductRole = {
  AGENT: 'AGENT',
  SUPERVISOR: 'SUPERVISOR',
  PRODUCT_ADMIN: 'PRODUCT_ADMIN',
} as const;
export type ProductRole = (typeof ProductRole)[keyof typeof ProductRole];

/** API key scope. The catalog of scopes is defined with the API key use cases (auth-and-identity). */
export type Scope = string;

export interface ProductMembership {
  readonly productId: string;
  readonly role: ProductRole;
}

/** Every authentication path ends in one of these (ADR-0017); never built from token claims. */
export type ActorRef =
  | {
      readonly type: 'AGENT';
      readonly agentId: string;
      readonly platformAdmin: boolean;
      readonly memberships: ReadonlyArray<ProductMembership>;
      readonly teamIds: readonly string[];
    }
  | {
      readonly type: 'CONTACT';
      readonly contactId: string;
      readonly productId: string;
      readonly companyScope: boolean;
    }
  | {
      readonly type: 'SERVICE';
      readonly productId: string;
      readonly apiKeyId: string;
      readonly scopes: readonly Scope[];
    }
  | { readonly type: 'SYSTEM'; readonly reason: string }; // scheduler, automations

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
