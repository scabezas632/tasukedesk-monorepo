import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantDirectoryReader } from '../directory/global-directory.js';
import type { TenantContext } from './tenant-context.js';

/**
 * How a guard finds the tenant of a request (ADR-0030 §3): from the key the request brings, through the global directory, BEFORE any tenant-scoped
 * data is read. A key the directory knows stamps its tenant on the request's write-once `TenantContext` and answers it (the guard puts it on the actor);
 * an unknown key stamps nothing and answers `None`, which every guard turns into its usual generic failure, so nobody learns which tenants exist.
 */
export class TenantResolver {
  constructor(
    private readonly context: TenantContext,
    private readonly directory: TenantDirectoryReader,
  ) {}

  /** A customer request: the tenant of the product its `product-key` names. */
  async ofProduct(productId: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfProduct(productId));
  }

  /** A service request: the tenant of the key whose secret hashes to `secretHash`. */
  async ofApiKey(secretHash: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfApiKey(secretHash));
  }

  /**
   * An agent request: the tenant its Tasuke access token names (`tid`, signed by Tasuke when the token was issued in that tenant), if the directory
   * still holds it. The agent is then loaded in it, so an agent of another tenant is never found (Q5).
   */
  async ofAgentToken(tenantId: TenantId): Promise<Option<TenantId>> {
    return this.stamped((await this.directory.isTenant(tenantId)) ? Some(tenantId) : None);
  }

  /** A refresh or a logout of a panel session (ADR-0040): the tenant of the session that holds the token (by its hash). */
  async ofSessionToken(tokenHash: string): Promise<Option<TenantId>> {
    return this.stamped(await this.directory.tenantOfSessionToken(tokenHash));
  }

  private stamped(tenant: Option<TenantId>): Option<TenantId> {
    if (tenant.isSome()) this.context.set(tenant.unwrap());
    return tenant;
  }
}
