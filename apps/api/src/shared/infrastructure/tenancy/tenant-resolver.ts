import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../directory/global-directory.js';
import type { TenantContext } from './tenant-context.js';

/**
 * How a guard finds the tenant of a request (ADR-0030 §3): from the key the request brings, through the global directory, BEFORE any tenant-scoped
 * data is read. A key the directory knows stamps its tenant on the request's write-once `TenantContext` and answers it (the guard puts it on the actor);
 * an unknown key stamps nothing and answers `None`, which every guard turns into its usual generic failure, so nobody learns which tenants exist.
 * Every method is named for what it does: it STAMPS the request (a write, once), it is not a query.
 */
export class TenantResolver {
  constructor(
    private readonly context: TenantContext,
    private readonly directory: TenantDirectoryReader,
  ) {}

  /** A customer request: stamps the tenant of the product its `product-key` names, and answers it. */
  async stampFromProduct(productId: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfProduct(productId));
  }

  /** A service request: stamps the tenant of the key whose secret hashes to `secretHash`, and answers it. */
  async stampFromApiKey(secretHash: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfApiKey(secretHash));
  }

  /**
   * An agent request: stamps the tenant its Tasuke access token names (`tid`, signed by Tasuke when the token was issued in that tenant), if the directory
   * still holds it. The agent is then loaded in it, so an agent of another tenant is never found (Q5).
   */
  async stampFromAgentToken(tenantId: TenantId): Promise<Option<TenantId>> {
    return this.stamped((await this.directory.isTenant(tenantId)) ? Some(tenantId) : None);
  }

  /**
   * The return of a sign-in through an OIDC provider (ADR-0046 §3): the browser names no organization, the attempt it comes back to does. Stamps that tenant if the directory
   * still holds it, and answers it.
   */
  async stampFromSignInAttempt(tenantId: TenantId): Promise<Option<TenantId>> {
    return this.stamped((await this.directory.isTenant(tenantId)) ? Some(tenantId) : None);
  }

  /** A refresh or a logout of a panel session (ADR-0040): stamps the tenant of the session that holds the token (by its hash), and answers it. */
  async stampFromSessionToken(tokenHash: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfSessionToken(tokenHash));
  }

  /**
   * A sign-in that names its organization (ADR-0046 §8: the optional slug of the token exchange and the session opening, until the panel's subdomain names it): stamps the
   * tenant of that slug, and answers it. An unknown slug stamps nothing; the route answers the generic 401 of any failed sign-in, so no organization can be told to exist.
   */
  async stampFromTenantSlug(slug: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfSlug(slug));
  }

  private stamped(tenant: Option<TenantId>): Option<TenantId> {
    if (tenant.isSome()) this.context.set(tenant.unwrap());
    return tenant;
  }
}
