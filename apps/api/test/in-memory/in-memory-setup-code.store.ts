import type { SetupCodeEntry, SetupCodeStore } from '../../src/identity/application/ports/setup-codes.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** Same contract as the Mongo store: valid until it expires, and a claim burns every code of the organization. */
export class InMemorySetupCodeStore implements SetupCodeStore {
  readonly entries: SetupCodeEntry[] = [];

  add(entry: SetupCodeEntry): Promise<void> {
    this.entries.push(entry);
    return Promise.resolve();
  }

  isValid(hash: string, tenantId: TenantId, now: Date): Promise<boolean> {
    return Promise.resolve(this.entries.some((entry) => entry.hash === hash && entry.tenantId === tenantId && entry.expiresAt > now));
  }

  consume(hash: string, tenantId: TenantId, now: Date): Promise<boolean> {
    const valid = this.entries.some((entry) => entry.hash === hash && entry.tenantId === tenantId && entry.expiresAt > now);
    if (valid) void this.clear(tenantId); // synchronous: of two claims at once, one finds the code
    return Promise.resolve(valid);
  }

  clear(tenantId: TenantId): Promise<void> {
    for (let index = this.entries.length - 1; index >= 0; index--) if (this.entries[index]?.tenantId === tenantId) this.entries.splice(index, 1);
    return Promise.resolve();
  }
}
