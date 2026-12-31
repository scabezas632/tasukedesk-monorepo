import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { KnowledgeMembership, KnowledgeRole, ProductMembership, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AgentAvatar, AvatarRemovalReason, AvatarSource, NewAgentAvatar } from './agent-avatar.js';
import { changedPreferenceKeys, DEFAULT_AGENT_PREFERENCES, mergePreferences, restorePreferences } from './agent-preferences.js';
import type { PreferenceKey } from './agent-preferences.js';
import type { AgentPreferences, AgentPreferencesPatch } from './agent-preferences.js';
import { CurrentSessionIdentityCannotBeUnlinkedError, LastIdentityCannotBeUnlinkedError } from './agent-profile.errors.js';
import type { InvalidAgentPreferencesError } from './agent-profile.errors.js';
import {
  IdentityAlreadyLinkedError,
  IdentityNotLinkedError,
  InvalidAgentDataError,
  MembershipAlreadyExistsError,
  MembershipNotFoundError,
} from './identity.errors.js';

/** Who the person is at an identity provider. The subject is an opaque, possibly personal id: never in events. */
export interface LinkedIdentity {
  readonly provider: string;
  readonly subject: string;
}

export interface AgentSnapshot {
  id: string;
  version: number;
  displayName: string;
  /** Personal data, used only to map Slack users: never in events, audit or logs. */
  email: string | null;
  active: boolean;
  tenantAdmin: boolean;
  identities: LinkedIdentity[];
  memberships: ProductMembership[];
  /** ADR-0170 §9: the roles in Dojo, one per product, apart from the ones in Desk. */
  knowledgeMemberships: KnowledgeMembership[];
  /** ADR-0173 §9: the role «Publicador» of Shirase, of the organization. */
  bulletinPublisher: boolean;
  /** ADR-0191 §2: the permission «Responsable de privacidad», of the organization. */
  privacyOfficer: boolean;
  /** ADR-0102 §2: the version of the agent's own image, `null` for the initials. The bytes are in `AgentAvatarStore`. */
  avatar: AgentAvatar | null;
  /** ADR-0102 §5, §6: never in an event (only the keys that changed). */
  preferences: AgentPreferences;
}

/** A snapshot as a store may hold it: documents written before ADR-0102 have no avatar and no preferences, before ADR-0170 no Dojo roles, before ADR-0173 no role Publicador, and before ADR-0191 no privacy permission: they read as the defaults. */
export type StoredAgentSnapshot = Omit<AgentSnapshot, 'avatar' | 'preferences' | 'knowledgeMemberships' | 'bulletinPublisher' | 'privacyOfficer'> & {
  avatar?: AgentAvatar | null | undefined;
  preferences?: unknown;
  knowledgeMemberships?: KnowledgeMembership[] | undefined;
  bulletinPublisher?: boolean | undefined;
  privacyOfficer?: boolean | undefined;
};

/** Who renamed the agent (ADR-0102 §3): a TENANT_ADMIN (§3.3) or a sign-in through a trusted provider (§3.2). */
export type RenameOrigin = { readonly renamedBy: string } | { readonly provider: string };

/** The rules of ADR-0102 §4.5 need what the agent cannot know: the identity of the session that asks, and the providers of the organization that are active. */
export interface UnlinkOwnIdentityRules {
  readonly current: LinkedIdentity;
  readonly activeProviders: ReadonlySet<string>;
}

export interface RegisterAgentInput {
  readonly displayName: string;
  readonly email?: string | undefined;
  /** Only the deployment bootstrap creates a tenant admin directly (ADR-0017). */
  readonly tenantAdmin?: boolean;
}

export const AGENT_REGISTERED = 'identity.agent-registered';
export const IDENTITY_LINKED = 'identity.identity-linked';
export const IDENTITY_UNLINKED = 'identity.identity-unlinked';
export const PRODUCT_ROLE_GRANTED = 'identity.product-role-granted';
export const PRODUCT_ROLE_CHANGED = 'identity.product-role-changed';
export const PRODUCT_ROLE_REVOKED = 'identity.product-role-revoked';
// ADR-0170 §9: events of their own, because `product-role-*` makes the products context take the agent out of the product's teams.
export const KNOWLEDGE_ROLE_GRANTED = 'identity.knowledge-role-granted';
export const KNOWLEDGE_ROLE_CHANGED = 'identity.knowledge-role-changed';
export const KNOWLEDGE_ROLE_REVOKED = 'identity.knowledge-role-revoked';
// ADR-0173 §9: the role Publicador is of the organization, so its events name no product.
export const BULLETIN_PUBLISHER_GRANTED = 'identity.bulletin-publisher-granted';
export const BULLETIN_PUBLISHER_REVOKED = 'identity.bulletin-publisher-revoked';
// ADR-0191 §2: of the organization too.
export const PRIVACY_OFFICER_GRANTED = 'identity.privacy-officer-granted';
export const PRIVACY_OFFICER_REVOKED = 'identity.privacy-officer-revoked';
export const TENANT_ADMIN_GRANTED = 'identity.platform-admin-granted';
export const TENANT_ADMIN_REVOKED = 'identity.platform-admin-revoked';
export const AGENT_DEACTIVATED = 'identity.agent-deactivated';
export const AGENT_REACTIVATED = 'identity.agent-reactivated';
export const AGENT_PROVISIONED = 'identity.agent-provisioned';
export const AGENT_AVATAR_CHANGED = 'identity.agent-avatar-changed';
export const AGENT_AVATAR_REMOVED = 'identity.agent-avatar-removed';
export const AGENT_RENAMED = 'identity.agent-renamed';
export const AGENT_PREFERENCES_UPDATED = 'identity.agent-preferences-updated';

const PROVIDER = /^[a-z][a-z0-9-]{1,31}$/; // a slug: also keeps the provider free of personal data
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const MAX_TEXT = 255;
// C0 and C1 control characters (line breaks and tabs included) and the invisibles that can spoof what a reader sees: the bidi controls (U+061C, U+200E,
// U+200F, U+202A-U+202E, U+2066-U+2069), the zero-width space (U+200B), the word joiner (U+2060) and the byte order mark (U+FEFF). A display name is one
// line of text that reaches the customer's sender line (ADR-0048), and a provider's claim (ADR-0102 §3.2) must not be able to reorder or hide what the
// customer reads there. The other format characters stay valid on purpose: ZWNJ and ZWJ (U+200C, U+200D) spell Persian and Indic names and join emoji,
// and the soft hyphen (U+00AD) only marks where a word may break.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u;
// A lone surrogate is no character at all (half of a pair cut away): with the `u` flag a whole pair is one code point, so only a lone half matches.
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * The longest start of `text` that fits a display name (255 UTF-16 code units), cut on a grapheme boundary: never through a surrogate pair, an emoji joined by
 * ZWJ or a letter and its combining marks (a name is never cut through a surrogate pair or a joined sequence).
 */
export function truncateDisplayName(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  let cut = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    if (cut + segment.length > MAX_TEXT) break;
    cut += segment.length;
  }
  if (cut > 0) return text.slice(0, cut);
  // The first grapheme alone is over the cap: cut it on a code point, so the name is never emptied nor a pair split.
  let points = '';
  for (const point of text) {
    if (points.length + point.length > MAX_TEXT) break;
    points += point;
  }
  return points;
}

/** ADR-0102 §3: whether `name`, once trimmed, may be an agent's display name. The one rule of a registration, a provisioning and a rename. */
export function isValidDisplayName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed !== '' && trimmed.length <= MAX_TEXT && !CONTROL_CHARACTERS.test(trimmed) && !LONE_SURROGATE.test(trimmed);
}

/**
 * Aggregate of the identity context (ADR-0017): linked identities, one role per product and application (Desk and
 * Dojo, ADR-0170 §9) and the platform admin mark. Events carry ids, roles and provider names only; the e-mail and the subject stay in the aggregate.
 */
export class Agent extends AggregateRoot<string> {
  /** The newest avatar version this instance has seen, removed ones included: a version is never handed out twice, not even before a save. */
  private lastAvatarVersion: number;

  private constructor(private state: AgentSnapshot) {
    super(state.id, state.version);
    this.lastAvatarVersion = state.avatar?.version ?? 0;
  }

  static register(input: RegisterAgentInput, ctx: DomainContext): Result<Agent, InvalidAgentDataError> {
    const displayName = input.displayName.trim();
    if (!isValidDisplayName(displayName)) return Err(new InvalidAgentDataError('displayName'));
    const email = input.email?.trim().toLowerCase() ?? null;
    if (email !== null && (!EMAIL.test(email) || email.length > MAX_TEXT)) return Err(new InvalidAgentDataError('email'));
    const tenantAdmin = input.tenantAdmin === true;
    const agent = new Agent({
      id: ctx.nextId(), version: 0, displayName, email, active: true, tenantAdmin, identities: [], memberships: [], knowledgeMemberships: [], bulletinPublisher: false, privacyOfficer: false, avatar: null, preferences: DEFAULT_AGENT_PREFERENCES,
    });
    agent.emit(AGENT_REGISTERED, { platformAdmin: tenantAdmin }, ctx); // the published payload key keeps its name (ADR-0030)
    return Ok(agent);
  }

  /**
   * ADR-0046 §13, JIT: a sign-in the organization's provider verified, with an allowed domain, and no agent that holds the identity, creates the agent. With NO roles and NO
   * teams and never a tenant admin (ADR-0026: nobody grants themselves anything): somebody of the organization gives them what they need. Recorded as a registration, the
   * link of the identity and the provisioning itself (ids and the provider only: never the e-mail, the name or the subject).
   */
  static provision(input: { readonly displayName: string; readonly email?: string | undefined; readonly identity: LinkedIdentity }, ctx: DomainContext): Result<Agent, InvalidAgentDataError> {
    const registered = Agent.register({ displayName: truncateDisplayName(input.displayName.trim()), email: input.email }, ctx);
    if (registered.isErr()) return registered;
    const agent = registered.unwrap();
    const linked = agent.linkIdentity(input.identity, ctx);
    if (linked.isErr()) {
      const error = linked.unwrapErr();
      return Err(error instanceof InvalidAgentDataError ? error : new InvalidAgentDataError('provider')); // a new agent holds no identity: only invalid data can fail
    }
    agent.emit(AGENT_PROVISIONED, { provider: input.identity.provider }, ctx);
    return Ok(agent);
  }

  static fromSnapshot(snapshot: StoredAgentSnapshot): Agent {
    return new Agent({
      ...snapshot,
      identities: [...snapshot.identities],
      memberships: [...snapshot.memberships],
      knowledgeMemberships: [...(snapshot.knowledgeMemberships ?? [])],
      bulletinPublisher: snapshot.bulletinPublisher ?? false,
      privacyOfficer: snapshot.privacyOfficer ?? false,
      avatar: snapshot.avatar ?? null,
      preferences: restorePreferences(snapshot.preferences),
    });
  }

  linkIdentity(identity: LinkedIdentity, ctx: DomainContext): Result<void, InvalidAgentDataError | IdentityAlreadyLinkedError> {
    if (!PROVIDER.test(identity.provider)) return Err(new InvalidAgentDataError('provider'));
    if (identity.subject.trim() === '' || identity.subject.length > MAX_TEXT) return Err(new InvalidAgentDataError('subject'));
    if (this.indexOfIdentity(identity) >= 0) return Err(new IdentityAlreadyLinkedError(identity.provider));
    this.state = { ...this.state, identities: [...this.state.identities, { provider: identity.provider, subject: identity.subject }] };
    this.emit(IDENTITY_LINKED, { provider: identity.provider }, ctx);
    return Ok(undefined);
  }

  /** No use case calls it yet (tests arrange with it). One that does forgets the identity's last sign-in in its unit of work, as the agent's own unlink does (ADR-0102 §4.2). */
  unlinkIdentity(identity: LinkedIdentity, ctx: DomainContext): Result<void, IdentityNotLinkedError> {
    const index = this.indexOfIdentity(identity);
    if (index < 0) return Err(new IdentityNotLinkedError(identity.provider));
    this.state = { ...this.state, identities: this.state.identities.filter((_, i) => i !== index) };
    this.emit(IDENTITY_UNLINKED, { provider: identity.provider }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0102 §4.5: the agent unlinks its identities at `provider` itself. Never the identity of the current session, never the last one, and never so that no identity
   * at an active provider is left. Answers what it removed (an agent may, rarely, hold two accounts at one provider: both go). Each one is recorded as an unlink.
   */
  unlinkOwnIdentity(
    provider: string,
    rules: UnlinkOwnIdentityRules,
    ctx: DomainContext,
  ): Result<LinkedIdentity[], IdentityNotLinkedError | CurrentSessionIdentityCannotBeUnlinkedError | LastIdentityCannotBeUnlinkedError> {
    const removed = this.state.identities.filter((i) => i.provider === provider);
    if (removed.length === 0) return Err(new IdentityNotLinkedError(provider));
    if (removed.some((i) => i.subject === rules.current.subject && i.provider === rules.current.provider)) return Err(new CurrentSessionIdentityCannotBeUnlinkedError());
    const remaining = this.state.identities.filter((i) => i.provider !== provider);
    if (!remaining.some((i) => rules.activeProviders.has(i.provider))) return Err(new LastIdentityCannotBeUnlinkedError());
    this.state = { ...this.state, identities: remaining };
    for (const identity of removed) this.emit(IDENTITY_UNLINKED, { provider: identity.provider }, ctx);
    return Ok(removed.map((i) => ({ provider: i.provider, subject: i.subject })));
  }

  /**
   * ADR-0102 §2: a new image, with a version this agent never used (the served URL carries it and is cached for long). The use case stores the bytes under the
   * version it answers. The event carries the version and where it came from, never the image.
   */
  changeAvatar(source: AvatarSource, ctx: DomainContext): Result<NewAgentAvatar, never> {
    // Newer than any version this agent ever had: each avatar got at least the version of the save that recorded it, so the stored version bounds the removed ones.
    const version = Math.max(this.version, this.lastAvatarVersion) + 1;
    this.lastAvatarVersion = version;
    const avatar = { version, storageId: ctx.nextId() }; // a fresh id per attempt, even when a rolled-back one took this version
    this.state = { ...this.state, avatar };
    this.emit(AGENT_AVATAR_CHANGED, { avatarVersion: version, source: source.kind, ...(source.kind === 'PROVIDER' ? { provider: source.provider } : {}) }, ctx);
    return Ok(avatar);
  }

  /**
   * ADR-0102 §2.6, §2.10: back to the initials. `byAdmin`: a TENANT_ADMIN removed it, with a reason that goes into the audit. Answers the avatar removed, so the use case
   * deletes its bytes; removing nothing changes and records nothing.
   */
  removeAvatar(ctx: DomainContext, byAdmin?: { readonly removedBy: string; readonly reason: AvatarRemovalReason }): Result<Option<AgentAvatar>, never> {
    const current = this.state.avatar;
    if (current === null) return Ok(None);
    this.state = { ...this.state, avatar: null };
    this.emit(AGENT_AVATAR_REMOVED, { avatarVersion: current.version, ...(byAdmin === undefined ? {} : { reason: byAdmin.reason, removedBy: byAdmin.removedBy }) }, ctx);
    return Ok(Some(current));
  }

  /**
   * ADR-0102 §3: the display name, one line of at most 255 characters without control characters. Recorded with who renamed it, never the name (the audit says THAT
   * it changed). The same name changes and records nothing.
   */
  rename(displayName: string, origin: RenameOrigin, ctx: DomainContext): Result<void, InvalidAgentDataError> {
    const name = displayName.trim();
    if (!isValidDisplayName(name)) return Err(new InvalidAgentDataError('displayName'));
    if (name === this.state.displayName) return Ok(undefined);
    this.state = { ...this.state, displayName: name };
    this.emit(AGENT_RENAMED, 'renamedBy' in origin ? { renamedBy: origin.renamedBy } : { provider: origin.provider }, ctx);
    return Ok(undefined);
  }

  /** ADR-0102 §5.5, §6: a partial update, each key validated; an unknown value is refused and nothing changes. Recorded with the keys that changed, never their values. */
  updatePreferences(patch: AgentPreferencesPatch, ctx: DomainContext): Result<readonly PreferenceKey[], InvalidAgentPreferencesError> {
    const merged = mergePreferences(this.state.preferences, patch);
    if (merged.isErr()) return merged;
    const { preferences, changed } = merged.unwrap();
    if (changed.length === 0) return Ok([]);
    this.state = { ...this.state, preferences };
    this.emit(AGENT_PREFERENCES_UPDATED, { keys: changed }, ctx);
    return Ok(changed);
  }

  /**
   * ADR-0102 §9.2: what a deactivated agent's profile keeps of the person is erased: the image goes (the use case deletes its bytes), the notification preferences are
   * erased and the others reset to their defaults. The display name and the identities stay (the history and ADR-0046 §13 need them). Recorded as a removal of the
   * image and an update of the preferences (version and keys only). Idempotent, and nothing for an agent that is active again: its reactivation already erased the
   * same (`reactivate`), and what it chose since is its own.
   */
  eraseProfile(ctx: DomainContext): Result<Option<AgentAvatar>, never> {
    if (this.state.active) return Ok(None);
    const removed = this.removeAvatar(ctx).unwrap(); // Result<_, never>
    const changed = changedPreferenceKeys(this.state.preferences, DEFAULT_AGENT_PREFERENCES);
    if (changed.length > 0) {
      this.state = { ...this.state, preferences: DEFAULT_AGENT_PREFERENCES };
      this.emit(AGENT_PREFERENCES_UPDATED, { keys: changed }, ctx);
    }
    return Ok(removed);
  }

  grantProductRole(productId: string, role: ProductRole, ctx: DomainContext): Result<void, MembershipAlreadyExistsError> {
    if (this.membershipOf(productId) !== undefined) return Err(new MembershipAlreadyExistsError(productId));
    this.state = { ...this.state, memberships: [...this.state.memberships, { productId, role }] };
    this.emit(PRODUCT_ROLE_GRANTED, { productId, role }, ctx, productId);
    return Ok(undefined);
  }

  changeProductRole(productId: string, role: ProductRole, ctx: DomainContext): Result<void, MembershipNotFoundError> {
    const current = this.membershipOf(productId);
    if (current === undefined) return Err(new MembershipNotFoundError(productId));
    if (current.role === role) return Ok(undefined);
    this.state = { ...this.state, memberships: this.state.memberships.map((m) => (m.productId === productId ? { productId, role } : m)) };
    this.emit(PRODUCT_ROLE_CHANGED, { productId, from: current.role, to: role }, ctx, productId);
    return Ok(undefined);
  }

  revokeProductRole(productId: string, ctx: DomainContext): Result<void, MembershipNotFoundError> {
    const current = this.membershipOf(productId);
    if (current === undefined) return Err(new MembershipNotFoundError(productId));
    this.state = { ...this.state, memberships: this.state.memberships.filter((m) => m.productId !== productId) };
    this.emit(PRODUCT_ROLE_REVOKED, { productId, role: current.role }, ctx, productId);
    return Ok(undefined);
  }

  grantKnowledgeRole(productId: string, role: KnowledgeRole, ctx: DomainContext): Result<void, MembershipAlreadyExistsError> {
    if (this.knowledgeMembershipOf(productId) !== undefined) return Err(new MembershipAlreadyExistsError(productId));
    this.state = { ...this.state, knowledgeMemberships: [...this.state.knowledgeMemberships, { productId, role }] };
    this.emit(KNOWLEDGE_ROLE_GRANTED, { productId, role }, ctx, productId);
    return Ok(undefined);
  }

  changeKnowledgeRole(productId: string, role: KnowledgeRole, ctx: DomainContext): Result<void, MembershipNotFoundError> {
    const current = this.knowledgeMembershipOf(productId);
    if (current === undefined) return Err(new MembershipNotFoundError(productId));
    if (current.role === role) return Ok(undefined);
    this.state = { ...this.state, knowledgeMemberships: this.state.knowledgeMemberships.map((m) => (m.productId === productId ? { productId, role } : m)) };
    this.emit(KNOWLEDGE_ROLE_CHANGED, { productId, from: current.role, to: role }, ctx, productId);
    return Ok(undefined);
  }

  revokeKnowledgeRole(productId: string, ctx: DomainContext): Result<void, MembershipNotFoundError> {
    const current = this.knowledgeMembershipOf(productId);
    if (current === undefined) return Err(new MembershipNotFoundError(productId));
    this.state = { ...this.state, knowledgeMemberships: this.state.knowledgeMemberships.filter((m) => m.productId !== productId) };
    this.emit(KNOWLEDGE_ROLE_REVOKED, { productId, role: current.role }, ctx, productId);
    return Ok(undefined);
  }

  /** ADR-0173 §9: idempotent, and allowed on a deactivated agent, like every other role. */
  grantBulletinPublisher(ctx: DomainContext): Result<void, never> {
    return this.setFlag('bulletinPublisher', true, BULLETIN_PUBLISHER_GRANTED, ctx);
  }

  revokeBulletinPublisher(ctx: DomainContext): Result<void, never> {
    return this.setFlag('bulletinPublisher', false, BULLETIN_PUBLISHER_REVOKED, ctx);
  }

  /** ADR-0191 §2: idempotent, like every other role. The administrator of the organization does not hold it by being it. */
  grantPrivacyOfficer(ctx: DomainContext): Result<void, never> {
    return this.setFlag('privacyOfficer', true, PRIVACY_OFFICER_GRANTED, ctx);
  }

  revokePrivacyOfficer(ctx: DomainContext): Result<void, never> {
    return this.setFlag('privacyOfficer', false, PRIVACY_OFFICER_REVOKED, ctx);
  }

  grantTenantAdmin(ctx: DomainContext): Result<void, never> {
    return this.setFlag('tenantAdmin', true, TENANT_ADMIN_GRANTED, ctx);
  }

  revokeTenantAdmin(ctx: DomainContext): Result<void, never> {
    return this.setFlag('tenantAdmin', false, TENANT_ADMIN_REVOKED, ctx);
  }

  deactivate(ctx: DomainContext): Result<void, never> {
    return this.setFlag('active', false, AGENT_DEACTIVATED, ctx);
  }

  /**
   * ADR-0102 §9.2: an agent comes back with its initials and the default preferences. The erasure that follows a deactivation runs later, through the outbox, and
   * changes nothing once the agent is active, so the reactivation erases the same first, in its own change (still deactivated, so `eraseProfile` applies). Answers the
   * avatar erased here, so the use case deletes its bytes after the commit. Idempotent: an active agent changes nothing and records nothing.
   */
  reactivate(ctx: DomainContext): Result<Option<AgentAvatar>, never> {
    if (this.state.active) return Ok(None);
    const erased = this.eraseProfile(ctx).unwrap(); // Result<_, never>
    this.setFlag('active', true, AGENT_REACTIVATED, ctx).unwrap(); // Result<_, never>
    return Ok(erased);
  }

  toSnapshot(): AgentSnapshot {
    return { ...this.state, version: this.version, identities: [...this.state.identities], memberships: [...this.state.memberships], knowledgeMemberships: [...this.state.knowledgeMemberships] };
  }

  /** Idempotent: setting a flag to its current value changes nothing and records nothing. */
  private setFlag(flag: 'tenantAdmin' | 'active' | 'bulletinPublisher' | 'privacyOfficer', value: boolean, type: string, ctx: DomainContext): Result<void, never> {
    if (this.state[flag] === value) return Ok(undefined);
    this.state = { ...this.state, [flag]: value };
    this.emit(type, {}, ctx);
    return Ok(undefined);
  }

  private indexOfIdentity(identity: LinkedIdentity): number {
    return this.state.identities.findIndex((i) => i.provider === identity.provider && i.subject === identity.subject);
  }

  private membershipOf(productId: string): ProductMembership | undefined {
    return this.state.memberships.find((m) => m.productId === productId);
  }

  private knowledgeMembershipOf(productId: string): KnowledgeMembership | undefined {
    return this.state.knowledgeMemberships.find((m) => m.productId === productId);
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext, productId: string | null = null): void {
    this.record(eventOf(type, { type: 'Agent', id: this.id, productId }, { agentId: this.id, ...payload }, ctx));
  }
}
