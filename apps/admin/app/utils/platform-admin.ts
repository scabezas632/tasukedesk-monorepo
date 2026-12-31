import type { Agent, AgentKnowledgeMembershipsItemRole, ApiKey, RemoveAgentAvatarRequestReason } from '@tasuke/sdk';
import { UNKNOWN } from './directory';
import { listAvatarOf } from './agent-avatar';
import { APPLICATIONS } from './applications';
import type { ApplicationId } from './applications';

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

/** ADR-0170 §9: the roles of Desk and the ones of Dojo, granted apart. */
export type DeskRole = Agent['memberships'][number]['role'];
export type DojoRole = AgentKnowledgeMembershipsItemRole;
/** ADR-0173 §9: the one role of Shirase, «Publicador», which belongs to the organization. */
export type PanelRole = DeskRole | DojoRole | 'PUBLISHER';

/** The roles each application gives, from the least, and the one a new role starts as (ADR-0121 §1, ADR-0170 §9). */
export const APPLICATION_ROLES: Readonly<Record<ApplicationId, { readonly roles: readonly PanelRole[]; readonly first: PanelRole }>> = {
  desk: { roles: ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'], first: 'AGENT' },
  dojo: { roles: ['AUTHOR', 'EDITOR'], first: 'AUTHOR' },
  shirase: { roles: ['PUBLISHER'], first: 'PUBLISHER' },
};

export const isDojoRole = (role: PanelRole): role is DojoRole => APPLICATION_ROLES.dojo.roles.includes(role);
export const applicationOfRole = (role: PanelRole): ApplicationId => (role === 'PUBLISHER' ? 'shirase' : isDojoRole(role) ? 'dojo' : 'desk');

export interface RoleOfRow {
  /** Both are empty for «Publicador», which has no product. */
  readonly productId: string;
  readonly productName: string;
  readonly role: PanelRole;
}

/** The roles of one application, or, under `all`, the ones that count in every application: the product administrator of Desk (ADR-0170 §9). */
export interface AccessLine {
  readonly key: ApplicationId | 'all';
  readonly roles: readonly RoleOfRow[];
  /** ADR-0173 §9: they publish in Shirase by administering the organization, without the role. */
  readonly administers?: true;
}

export interface AgentRow {
  readonly id: string;
  readonly name: string;
  /** Their image at the size of a list (ADR-0102 §2), when they have one. */
  readonly avatar: string | undefined;
  readonly active: boolean;
  readonly platformAdmin: boolean;
  /** ADR-0191 §2: they attend the personal data requests of the organization. */
  readonly privacyOfficer: boolean;
  readonly isMe: boolean;
  /** Whether the panel offers to change this agent's roles, platform mark and activity: never one's own account (the API refuses it too), never a deactivated agent. */
  readonly canAdminister: boolean;
  /** Whether the panel offers to reactivate this agent: a deactivated one, never one's own account (the API refuses it too). */
  readonly canReactivate: boolean;
  /** One line per application they hold a role in, in the panel's order, then `all`; none without a role. */
  readonly accesses: readonly AccessLine[];
  readonly providers: readonly string[];
  /** When the live invitation to link an account expires (ADR-0069 §11), if the agent has one. Never its value. */
  readonly invitationExpiresAt: string | undefined;
}

/** What a person can be asked to do in the row of someone, besides changing or removing one of their roles. */
export type PersonAct = 'grant' | 'link' | 'invite' | 'revokeInvitation' | 'platformAdmin' | 'privacyOfficer' | 'removeAvatar' | 'deactivate' | 'reactivate';

const byName = (a: string, b: string): number => a.localeCompare(b);

type Held = Omit<RoleOfRow, 'productName'>;

const ROLES_HELD: Readonly<Record<AccessLine['key'], (agent: Agent) => readonly Held[]>> = {
  desk: (agent) => agent.memberships.filter(({ role }) => role !== 'PRODUCT_ADMIN'),
  dojo: (agent) => agent.knowledgeMemberships ?? [],
  shirase: (agent) => (agent.bulletinPublisher === true ? [{ productId: '', role: 'PUBLISHER' }] : []),
  all: (agent) => agent.memberships.filter(({ role }) => role === 'PRODUCT_ADMIN'),
};

/** The agents as the table shows them: their roles by the name of their product (a dash for one the list does not know), the identities by provider, and whether the viewer may administer each. */
export function agentRows(agents: readonly Agent[], products: readonly ProductChoice[], meId: string | undefined): AgentRow[] {
  const nameOf = (id: string): string => products.find((product) => product.id === id)?.name ?? UNKNOWN;
  const lineOf = (agent: Agent, key: AccessLine['key']): AccessLine => ({
    key,
    ...(key === 'shirase' && agent.platformAdmin && agent.active && agent.bulletinPublisher !== true ? { administers: true } : {}),
    roles: ROLES_HELD[key](agent).map(({ productId, role }) => ({ productId, role, productName: productId === '' ? '' : nameOf(productId) })).sort((a, b) => byName(a.productName, b.productName)),
  });
  return agents.map((agent) => {
    const isMe = agent.id === meId;
    return {
      id: agent.id,
      name: agent.displayName,
      avatar: listAvatarOf(agent),
      active: agent.active,
      platformAdmin: agent.platformAdmin,
      privacyOfficer: agent.privacyOfficer === true,
      isMe,
      canAdminister: !isMe && agent.active,
      canReactivate: !isMe && !agent.active,
      accesses: ([...APPLICATIONS, 'all'] as const).map((key) => lineOf(agent, key)).filter((line) => line.roles.length > 0 || line.administers),
      providers: agent.identities.map((identity) => identity.provider),
      invitationExpiresAt: agent.invitation?.expiresAt,
    };
  });
}

/** The products an agent can be given a role in, for an application: the active ones where they have none yet in it (the administrator of a product needs no other). */
export function grantableProducts(row: AgentRow, products: readonly ProductChoice[], application: ApplicationId): ProductChoice[] {
  if (application === 'shirase') return []; // ADR-0173 §9: its role has no product
  const has = new Set(row.accesses.filter((line) => line.key === application || line.key === 'all').flatMap((line) => line.roles.map((role) => role.productId)));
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
