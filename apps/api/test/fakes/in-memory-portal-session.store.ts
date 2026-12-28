import type { PortalReturn, PortalSession, PortalSessionStore } from '../../src/contacts/application/ports/portal-session.store.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const optional = <T>(value: T | undefined): Option<T> => (value === undefined ? None : Some(value));

/** Same contract as the Mongo store. */
export class InMemoryPortalSessionStore implements PortalSessionStore {
  readonly returns = new TenantRows<PortalReturn & { readonly taken: boolean }>();
  readonly sessions = new TenantRows<PortalSession>();

  keepReturn(returned: PortalReturn): Promise<boolean> {
    if (this.returns.values().some(({ tokenKey }) => tokenKey === returned.tokenKey)) return Promise.resolve(false);
    this.returns.set(returned.codeHash, { ...returned, taken: false });
    return Promise.resolve(true);
  }

  takeReturn(codeHash: string, now: Date): Promise<Option<PortalReturn>> {
    const found = this.returns.get(codeHash);
    if (found === undefined || found.taken || found.expiresAt <= now) return Promise.resolve(None);
    this.returns.set(codeHash, { ...found, taken: true });
    const { tokenKey, domain, nonce, identity, customer, returnedAt, expiresAt, rememberedUntil } = found;
    return Promise.resolve(Some({ codeHash, tokenKey, domain, nonce, identity, customer, returnedAt, expiresAt, rememberedUntil }));
  }

  open(session: PortalSession): Promise<void> {
    this.sessions.set(session.id, session);
    return Promise.resolve();
  }

  bySecret(secretHash: string): Promise<Option<PortalSession>> {
    return Promise.resolve(optional(this.sessions.values().find((session) => session.secretHash === secretHash)));
  }

  byId(id: string): Promise<Option<PortalSession>> {
    return Promise.resolve(optional(this.sessions.get(id)));
  }

  end(secretHash: string): Promise<void> {
    for (const { id } of this.sessions.values().filter((session) => session.secretHash === secretHash)) this.sessions.delete(id);
    return Promise.resolve();
  }

  endOf(ownerId: string, identity: string | null): Promise<void> {
    for (const session of this.sessions.values()) if (session.ownerId === ownerId && session.identity !== identity) this.sessions.delete(session.id);
    return Promise.resolve();
  }
}
