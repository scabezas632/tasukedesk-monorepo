import { AcademyPortalDomainTakenError } from '../../src/knowledge/domain/academy-portal.errors.js';
import { AcademyPortal } from '../../src/knowledge/domain/academy-portal.js';
import type { AcademyPortalOwner, AcademyPortalSnapshot } from '../../src/knowledge/domain/academy-portal.js';
import type { AcademyPortalRepository } from '../../src/knowledge/domain/academy-portal.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const canonical = (id: string): string => canonicalUuid(id) ?? id;
const ownerOf = (owner: AcademyPortalOwner): AcademyPortalOwner => (owner.productId === undefined ? { groupId: canonical(owner.groupId) } : { productId: canonical(owner.productId) });
const idOf = (owner: AcademyPortalOwner): string => canonical(owner.productId ?? owner.groupId);

/** Same contract as the Mongo repository: a write conditional on the version, and one portal on in each domain. */
export class InMemoryAcademyPortalRepository implements AcademyPortalRepository {
  private readonly rows = new TenantRows<AcademyPortalSnapshot>();
  readonly outbox: DomainEvent[] = [];

  of(owner: AcademyPortalOwner): Promise<AcademyPortal> {
    const row = this.rows.get(idOf(owner));
    return Promise.resolve(row === undefined ? AcademyPortal.initial(ownerOf(owner)) : AcademyPortal.fromSnapshot(row));
  }

  atDomain(domain: string): Promise<Option<AcademyPortal>> {
    const row = this.rows.values().find((kept) => kept.on && kept.domain === domain);
    return Promise.resolve(row === undefined ? None : Some(AcademyPortal.fromSnapshot(row)));
  }

  takenDomains(): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(new Map(this.rows.values().flatMap(({ on, domain, owner }) => (on && domain !== null ? [[domain, idOf(owner)] as const] : []))));
  }

  async save(portal: AcademyPortal): Promise<Result<void, ConcurrencyError | AcademyPortalDomainTakenError>> {
    const snapshot = portal.toSnapshot();
    if ((this.rows.get(portal.id)?.version ?? 0) !== snapshot.version) return Err(new ConcurrencyError('AcademyPortal', portal.id));
    const holder = snapshot.on && snapshot.domain !== null ? (await this.takenDomains()).get(snapshot.domain) : undefined;
    if (holder !== undefined && holder !== portal.id) return Err(new AcademyPortalDomainTakenError());
    this.rows.set(portal.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...portal.pullEvents());
    return Ok(undefined);
  }

  forget(owner: AcademyPortalOwner): Promise<void> {
    this.rows.delete(idOf(owner));
    return Promise.resolve();
  }
}
