import type { Agent, ApiKey, RemoveAgentAvatarRequestReason } from '@tasuke/sdk';
import { UNKNOWN } from './directory';
import { listAvatarOf } from './agent-avatar';

export interface ProductChoice {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly active: boolean;
}

type Cleaned = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'TOO_LONG' };

function bounded(text: string, max: number): Cleaned {
  const value = text.trim();
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return value.length > max ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/** The bounds of the wire (the API refuses anything else): an agent's name and an identity's subject up to 255 characters, the label of a key up to 100. */
export const cleanAgentName = (text: string): Cleaned => bounded(text, 255);
/** The e-mail as typed, optional: nothing (blank) is `undefined`, up to 255 characters; whether it is an address is the API's to say. It is sent and then forgotten: never listed, never in a message. */
export function cleanEmail(text: string): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false; readonly reason: 'TOO_LONG' } {
  const value = text.trim();
  if (value === '') return { ok: true, value: undefined };
  return value.length > 255 ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}
export const cleanSubject = (text: string): Cleaned => bounded(text, 255);
export const cleanKeyLabel = (text: string): Cleaned => bounded(text, 100);

/** What a key can be allowed to do (`tickets:create`, `tickets:read`, `analytics:read`), in the order the API lists them. */
export const scopeChoices: readonly ApiKey['scopes'][number][] = ['tickets:create', 'tickets:read', 'analytics:read'];

export interface AgentRow {
  readonly id: string;
  readonly name: string;
  /** Their image at the size of a list (ADR-0102 §2), when they have one. */
  readonly avatar: string | undefined;
  readonly active: boolean;
  readonly platformAdmin: boolean;
  readonly isMe: boolean;
  /** Whether the panel offers to change this agent's roles, platform mark and activity: never one's own account (the API refuses it too), never a deactivated agent. */
  readonly canAdminister: boolean;
  /** Whether the panel offers to reactivate this agent: a deactivated one, never one's own account (the API refuses it too). */
  readonly canReactivate: boolean;
  readonly roles: ReadonlyArray<{ readonly productId: string; readonly productName: string; readonly role: Agent['memberships'][number]['role'] }>;
  readonly providers: readonly string[];
  /** When the live invitation to link an account expires (ADR-0069 §11), if the agent has one. Never its value. */
  readonly invitationExpiresAt: string | undefined;
}

const byName = (a: string, b: string): number => a.localeCompare(b);

/** The agents as the table shows them: the roles by the name of their product (a dash for one the list does not know), the identities by provider, and whether the viewer may administer each. */
export function agentRows(agents: readonly Agent[], products: readonly ProductChoice[], meId: string | undefined): AgentRow[] {
  const nameOf = (id: string): string => products.find((product) => product.id === id)?.name ?? UNKNOWN;
  return agents.map((agent) => {
    const isMe = agent.id === meId;
    return {
      id: agent.id,
      name: agent.displayName,
      avatar: listAvatarOf(agent),
      active: agent.active,
      platformAdmin: agent.platformAdmin,
      isMe,
      canAdminister: !isMe && agent.active,
      canReactivate: !isMe && !agent.active,
      roles: agent.memberships.map((membership) => ({ productId: membership.productId, productName: nameOf(membership.productId), role: membership.role })).sort((a, b) => byName(a.productName, b.productName)),
      providers: agent.identities.map((identity) => identity.provider),
      invitationExpiresAt: agent.invitation?.expiresAt,
    };
  });
}

/** The products an agent can be given a role in: the active ones where they have none yet. */
export function grantableProducts(row: AgentRow, products: readonly ProductChoice[]): ProductChoice[] {
  const has = new Set(row.roles.map((role) => role.productId));
  return products.filter((product) => product.active && !has.has(product.id)).sort((a, b) => byName(a.name, b.name));
}

export interface KeyRow {
  readonly id: string;
  readonly label: string;
  readonly prefix: string;
  readonly productName: string;
  readonly scopes: readonly string[];
  readonly state: 'active' | 'revoked';
  readonly used: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
}

/** The API keys as the table shows them, in the order the API gave them. Nothing secret is here: the API never returns one after creation. */
export function keyRows(keys: readonly ApiKey[], products: readonly ProductChoice[]): KeyRow[] {
  return keys.map((key) => ({
    id: key.id,
    label: key.label,
    prefix: key.prefix,
    productName: products.find((product) => product.id === key.productId)?.name ?? UNKNOWN,
    scopes: key.scopes,
    state: key.revokedAt === null ? 'active' : 'revoked',
    used: key.lastUsedAt !== null,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
  }));
}

/** A list of every reason the API takes: one the SDK gains and the list lacks fails to compile, naming it (`missing`). */
const everyReason = <const L extends readonly RemoveAgentAvatarRequestReason[]>(
  list: L & ([Exclude<RemoveAgentAvatarRequestReason, L[number]>] extends [never] ? unknown : { readonly missing: Exclude<RemoveAgentAvatarRequestReason, L[number]> }),
): L => list;

/** ADR-0102 §2.10: why an administrator removes another agent's image, in the order the dialog offers them; the words are `platform.agents.avatarRemovalReason.<REASON>`. */
export const AVATAR_REMOVAL_REASONS = everyReason(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER']);

export const isAvatarRemovalReason = (value: string): value is RemoveAgentAvatarRequestReason => (AVATAR_REMOVAL_REASONS as readonly string[]).includes(value);
