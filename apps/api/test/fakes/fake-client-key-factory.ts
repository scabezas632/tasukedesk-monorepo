import type { ClientKeyFactory } from '../../src/identity/application/ports/client-keys.js';
import type { UnpublishedClientKey } from '../../src/identity/domain/oidc-settings.js';
import { SecretSealingNotConfiguredError } from '../../src/shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';
import type { SealedSecret } from '../../src/shared/kernel/sealed-secret.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** A `ClientKeyFactory` with readable keys (`key-1`, `key-2`, ...) and their owner in the sealed private part; `available: false` plays a missing master key. */
export class FakeClientKeyFactory implements ClientKeyFactory {
  private count = 0;

  constructor(private readonly available = true) {}

  create(owner: { readonly tenantId: TenantId; readonly slug: string }, createdAt: Date): Promise<Result<UnpublishedClientKey, SecretSealingNotConfiguredError>> {
    if (!this.available) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.count += 1;
    const kid = `key-${this.count}`;
    // The certificate (F39) is a readable stand-in: `cert-<n>` in base64, valid for two years from the key's creation.
    const certificate = { der: Buffer.from(`cert-${this.count}`).toString('base64'), notBefore: createdAt, notAfter: new Date(createdAt.getTime() + 730 * 86_400_000) };
    return Promise.resolve(Ok({ kid, publicJwk: { kty: 'RSA', n: `n-${this.count}`, e: 'AQAB', kid, alg: 'RS256', use: 'sig' }, privateKey: `sealed(${owner.tenantId}:${owner.slug}:${kid})` as SealedSecret, createdAt, certificate }));
  }
}
