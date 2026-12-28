import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { PortalReturn, PortalSession, PortalSessionStore } from '../../application/ports/portal-session.store.js';
import type { PortalReturnDoc, PortalSessionDoc } from './portal-session.schema.js';

function sessionOf(doc: PortalSessionDoc | null): Option<PortalSession> {
  if (doc === null) return None;
  const { _id, secretHash, domain, identity, ownerId, contactId, followsCompanyId, openedAt, expiresAt } = doc;
  const company = followsCompanyId === null ? null : fromBinary(followsCompanyId);
  return Some({ id: fromBinary(_id), secretHash, domain, identity, ownerId: fromBinary(ownerId), contactId: fromBinary(contactId), followsCompanyId: company, openedAt, expiresAt });
}

/** `portal_returns` and `portal_sessions` (ADR-0176 §4, §5) behind the tenant chokepoint. The database removes what expired. */
export class MongoPortalSessionStore implements PortalSessionStore {
  constructor(
    private readonly returns: TenantScopedCollection<PortalReturnDoc>,
    private readonly sessions: TenantScopedCollection<PortalSessionDoc>,
  ) {}

  async keepReturn({ tokenKey, rememberedUntil, ...returned }: PortalReturn): Promise<boolean> {
    try {
      await this.returns.create([{ _id: tokenKey, ...returned, taken: false, purgeAt: rememberedUntil }]);
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error; // a store that cannot answer: the token is not accepted on a guess
    }
  }

  async takeReturn(codeHash: string, now: Date): Promise<Option<PortalReturn>> {
    const doc = await this.returns.findOneAndUpdate({ codeHash, taken: false, expiresAt: { $gt: now } }, { $set: { taken: true } });
    if (doc?.customer === undefined) return None;
    const { _id, domain, nonce, identity, customer, returnedAt, expiresAt, purgeAt } = doc;
    await this.returns.updateOne({ _id }, { $unset: { customer: '' } });
    const { externalUserId, email, displayName, companyName, companyScope } = customer;
    return Some({
      codeHash,
      tokenKey: _id,
      domain,
      nonce,
      identity,
      customer: { externalUserId, email, displayName, companyScope, ...(companyName === undefined ? {} : { companyName }) },
      returnedAt,
      expiresAt,
      rememberedUntil: purgeAt,
    });
  }

  async open({ id, ownerId, contactId, followsCompanyId, ...session }: PortalSession): Promise<void> {
    const company = followsCompanyId === null ? null : toBinary(followsCompanyId);
    await this.sessions.create([{ _id: toBinary(id), ownerId: toBinary(ownerId), contactId: toBinary(contactId), followsCompanyId: company, ...session }]);
  }

  async bySecret(secretHash: string): Promise<Option<PortalSession>> {
    return sessionOf(await this.sessions.findOne({ secretHash }, { readPreference: 'primary' }));
  }

  async byId(id: string): Promise<Option<PortalSession>> {
    const canonical = canonicalUuid(id);
    return canonical === undefined ? None : sessionOf(await this.sessions.findOne({ _id: toBinary(canonical) }, { readPreference: 'primary' }));
  }

  async end(secretHash: string): Promise<void> {
    await this.sessions.deleteOne({ secretHash });
  }

  async endOf(ownerId: string, identity: string | null): Promise<void> {
    await this.sessions.deleteMany({ ownerId: toBinary(ownerId), ...(identity === null ? {} : { identity: { $ne: identity } }) });
  }
}
