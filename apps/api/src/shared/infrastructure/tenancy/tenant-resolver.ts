import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../directory/global-directory.js';
import type { TenantContext } from './tenant-context.js';

/**
 * The tenant of a credential that proves who an agent is (a Tasuke access token, a panel session's refresh token), by its standing (F17, Q4): an ACTIVE one is
 * stamped on the request; a SUSPENDED one is answered but never stamped, so none of its data is read; UNKNOWN when the directory does not hold it. Each caller
 * decides what the agent learns: the guard tells an authenticated agent the organization is suspended, a refresh answers the generic 401.
 */
export type CredentialTenant = { readonly kind: 'ACTIVE'; readonly tenantId: TenantId } | { readonly kind: 'SUSPENDED' } | { readonly kind: 'UNKNOWN' };

/**
 * How a guard finds the tenant of a request (ADR-0030 §3): from the key the request brings, through the global directory, BEFORE any tenant-scoped
 * data is read. A key the directory knows stamps its tenant on the request's write-once `TenantContext` and answers it (the guard puts it on the actor);
 * an unknown key stamps nothing and answers `None`, which every guard turns into its usual generic failure, so nobody learns which tenants exist.
 * Only an ACTIVE tenant is ever stamped (F17, Q4): a key of a suspended one stamps nothing and answers like an unknown key, except for the credentials of agents,
 * which answer its standing (`CredentialTenant`). Every method is named for what it does: it STAMPS the request (a write, once), it is not a query.
 */
export class TenantResolver {
  constructor(
    private readonly context: TenantContext,
    private readonly directory: TenantDirectoryReader,
  ) {}

  /** A customer request: stamps the tenant of the product its `product-key` names, if ACTIVE, and answers it. */
  async stampFromProduct(productId: string): Promise<Option<TenantId>> {
    return this.stampedIfActive(await this.directory.tenantOfProduct(productId));
  }

  /** ADR-0116 §2: a customer request of a group's widget: stamps the tenant of the group its `group-key` names, if ACTIVE, and answers it. */
  async stampFromGroup(groupId: string): Promise<Option<TenantId>> {
    return this.stampedIfActive(await this.directory.tenantOfGroup(groupId));
  }

  /** A service request: stamps the tenant of the key whose secret hashes to `secretHash`, if ACTIVE, and answers it. */
  async stampFromApiKey(secretHash: string): Promise<Option<TenantId>> {
    return this.stampedIfActive(await this.directory.tenantOfApiKey(secretHash));
  }

  /** ADR-0131 §2: a request with a personal access token: stamps the tenant of the token whose secret hashes to `secretHash`, if ACTIVE, and answers it. */
  async stampFromPersonalAccessToken(secretHash: string): Promise<Option<TenantId>> {
    return this.stampedIfActive(await this.directory.tenantOfPersonalAccessToken(secretHash));
  }

  /** ADR-0173 §6: a signal of a monitoring tool: stamps the tenant of the key whose secret hashes to `secretHash`, if ACTIVE, and answers it. */
  async stampFromMonitoringKey(secretHash: string): Promise<Option<TenantId>> {
    return this.stampedIfActive(await this.directory.tenantOfMonitoringKey(secretHash));
  }

  /**
   * An agent request: the tenant its Tasuke access token names (`tid`, signed by Tasuke when the token was issued in that tenant), by its standing; stamped if the
   * directory holds it ACTIVE. The agent is then loaded in it, so an agent of another tenant is never found (Q5).
   */
  async stampFromAgentToken(tenantId: TenantId): Promise<CredentialTenant> {
    return this.standingOf(Some(tenantId));
  }

  /**
   * The return of a sign-in through an OIDC provider (ADR-0046 §3): the browser names no organization, the attempt it comes back to does. Stamps that tenant if the directory
   * still holds it ACTIVE, and answers it.
   */
  async stampFromSignInAttempt(tenantId: TenantId): Promise<Option<TenantId>> {
    return this.stampedIfActive(Some(tenantId));
  }

  /**
   * ADR-0170 §7: a link anybody may open, which says its organization in its code. Nobody vouches for what it says, so it only tells where to look for what the link is of. Stamps that
   * tenant if the directory holds it ACTIVE, and answers it.
   */
  async stampFromPublicLink(tenantId: TenantId): Promise<Option<TenantId>> {
    return this.stampedIfActive(Some(tenantId));
  }

  /** A refresh or a logout of a panel session (ADR-0040): the tenant of the session that holds the token (by its hash), by its standing; stamped if ACTIVE. */
  async stampFromSessionToken(tokenHash: string): Promise<CredentialTenant> {
    return this.standingOf(await this.directory.tenantOfSessionToken(tokenHash));
  }

  /**
   * A sign-in that names its organization (ADR-0046 §8: the optional slug of the token exchange and the session opening, until the panel's subdomain names it): stamps the
   * tenant of that slug, and answers it. An unknown slug stamps nothing; the route answers the generic 401 of any failed sign-in, so no organization can be told to exist.
   */
  async stampFromTenantSlug(slug: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfSlug(slug));
  }

  private async standingOf(tenant: Option<TenantId>): Promise<CredentialTenant> {
    if (tenant.isNone()) return { kind: 'UNKNOWN' };
    const tenantId = tenant.unwrap();
    const status = await this.directory.statusOfTenant(tenantId);
    if (status.isNone()) return { kind: 'UNKNOWN' };
    if (status.unwrap() !== 'ACTIVE') return { kind: 'SUSPENDED' };
    this.context.set(tenantId);
    return { kind: 'ACTIVE', tenantId };
  }

  private async stampedIfActive(tenant: Option<TenantId>): Promise<Option<TenantId>> {
    const standing = await this.standingOf(tenant);
    return standing.kind === 'ACTIVE' ? Some(standing.tenantId) : None;
  }

  private stamped(tenant: Option<TenantId>): Option<TenantId> {
    if (tenant.isSome()) this.context.set(tenant.unwrap());
    return tenant;
  }
}
