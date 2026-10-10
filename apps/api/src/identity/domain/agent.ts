import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { ProductMembership, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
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
export const TENANT_ADMIN_GRANTED = 'identity.platform-admin-granted';
export const TENANT_ADMIN_REVOKED = 'identity.platform-admin-revoked';
export const AGENT_DEACTIVATED = 'identity.agent-deactivated';
export const AGENT_REACTIVATED = 'identity.agent-reactivated';
export const AGENT_PROVISIONED = 'identity.agent-provisioned';

const PROVIDER = /^[a-z][a-z0-9-]{1,31}$/; // a slug: also keeps the provider free of personal data
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const MAX_TEXT = 255;

/**
 * Aggregate of the identity context (ADR-0017): linked identities, one role per product and the platform
 * admin mark. Events carry ids, roles and provider names only; the e-mail and the subject stay in the aggregate.
 */
export class Agent extends AggregateRoot<string> {
  private constructor(private state: AgentSnapshot) {
    super(state.id, state.version);
  }

  static register(input: RegisterAgentInput, ctx: DomainContext): Result<Agent, InvalidAgentDataError> {
    const displayName = input.displayName.trim();
    if (displayName === '' || displayName.length > MAX_TEXT) return Err(new InvalidAgentDataError('displayName'));
    const email = input.email?.trim().toLowerCase() ?? null;
    if (email !== null && (!EMAIL.test(email) || email.length > MAX_TEXT)) return Err(new InvalidAgentDataError('email'));
    const tenantAdmin = input.tenantAdmin === true;
    const agent = new Agent({ id: ctx.nextId(), version: 0, displayName, email, active: true, tenantAdmin, identities: [], memberships: [] });
    agent.emit(AGENT_REGISTERED, { platformAdmin: tenantAdmin }, ctx); // the published payload key keeps its name (ADR-0030)
    return Ok(agent);
  }

  /**
   * ADR-0046 §13, JIT: a sign-in the organization's provider verified, with an allowed domain, and no agent that holds the identity, creates the agent. With NO roles and NO
   * teams and never a tenant admin (ADR-0026: nobody grants themselves anything): somebody of the organization gives them what they need. Recorded as a registration, the
   * link of the identity and the provisioning itself (ids and the provider only: never the e-mail, the name or the subject).
   */
  static provision(input: { readonly displayName: string; readonly email?: string | undefined; readonly identity: LinkedIdentity }, ctx: DomainContext): Result<Agent, InvalidAgentDataError> {
    const registered = Agent.register({ displayName: input.displayName.trim().slice(0, MAX_TEXT), email: input.email }, ctx);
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

  static fromSnapshot(snapshot: AgentSnapshot): Agent {
    return new Agent({ ...snapshot, identities: [...snapshot.identities], memberships: [...snapshot.memberships] });
  }

  linkIdentity(identity: LinkedIdentity, ctx: DomainContext): Result<void, InvalidAgentDataError | IdentityAlreadyLinkedError> {
    if (!PROVIDER.test(identity.provider)) return Err(new InvalidAgentDataError('provider'));
    if (identity.subject.trim() === '' || identity.subject.length > MAX_TEXT) return Err(new InvalidAgentDataError('subject'));
    if (this.indexOfIdentity(identity) >= 0) return Err(new IdentityAlreadyLinkedError(identity.provider));
    this.state = { ...this.state, identities: [...this.state.identities, { provider: identity.provider, subject: identity.subject }] };
    this.emit(IDENTITY_LINKED, { provider: identity.provider }, ctx);
    return Ok(undefined);
  }

  unlinkIdentity(identity: LinkedIdentity, ctx: DomainContext): Result<void, IdentityNotLinkedError> {
    const index = this.indexOfIdentity(identity);
    if (index < 0) return Err(new IdentityNotLinkedError(identity.provider));
    this.state = { ...this.state, identities: this.state.identities.filter((_, i) => i !== index) };
    this.emit(IDENTITY_UNLINKED, { provider: identity.provider }, ctx);
    return Ok(undefined);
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

  grantTenantAdmin(ctx: DomainContext): Result<void, never> {
    return this.setFlag('tenantAdmin', true, TENANT_ADMIN_GRANTED, ctx);
  }

  revokeTenantAdmin(ctx: DomainContext): Result<void, never> {
    return this.setFlag('tenantAdmin', false, TENANT_ADMIN_REVOKED, ctx);
  }

  deactivate(ctx: DomainContext): Result<void, never> {
    return this.setFlag('active', false, AGENT_DEACTIVATED, ctx);
  }

  reactivate(ctx: DomainContext): Result<void, never> {
    return this.setFlag('active', true, AGENT_REACTIVATED, ctx);
  }

  toSnapshot(): AgentSnapshot {
    return { ...this.state, version: this.version, identities: [...this.state.identities], memberships: [...this.state.memberships] };
  }

  /** Idempotent: setting a flag to its current value changes nothing and records nothing. */
  private setFlag(flag: 'tenantAdmin' | 'active', value: boolean, type: string, ctx: DomainContext): Result<void, never> {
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

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext, productId: string | null = null): void {
    this.record(eventOf(type, { type: 'Agent', id: this.id, productId }, { agentId: this.id, ...payload }, ctx));
  }
}
