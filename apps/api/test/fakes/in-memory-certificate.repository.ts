import type { CertificateRepository } from '../../src/knowledge/domain/certificate.repository.js';
import { Certificate } from '../../src/knowledge/domain/certificate.js';
import type { CertificateSnapshot } from '../../src/knowledge/domain/certificate.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version, and one of each thing per person. */
export class InMemoryCertificateRepository implements CertificateRepository {
  private readonly rows = new TenantRows<CertificateSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Certificate>> {
    return Promise.resolve(this.found(this.rows.get(canonicalUuid(id) ?? '')));
  }

  findOf(contactId: string, subjectId: string): Promise<Option<Certificate>> {
    return Promise.resolve(this.found(this.of(contactId).find((row) => row.subjectId === canonicalUuid(subjectId))));
  }

  findByCode(code: string): Promise<Option<Certificate>> {
    return Promise.resolve(this.found(this.rows.values().find((row) => row.link?.code === code)));
  }

  save(certificate: Certificate): Promise<Result<void, ConcurrencyError>> {
    const snapshot = certificate.toSnapshot();
    const another = this.of(snapshot.contactId).some((row) => row.subjectId === snapshot.subjectId && row.id !== snapshot.id);
    if (another || (this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Certificate', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...certificate.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  listOf(contactId: string, productIds: readonly string[]): Promise<readonly CertificateSnapshot[]> {
    return Promise.resolve(this.of(contactId).filter((row) => productIds.includes(row.productId)));
  }

  ofPeople(subjectId: string, contactIds: readonly string[]): Promise<ReadonlyMap<string, CertificateSnapshot>> {
    const theirs = this.rows.values().filter((row) => row.subjectId === subjectId && contactIds.includes(row.contactId));
    return Promise.resolve(new Map(theirs.map((row) => [row.contactId, row])));
  }

  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = productIds.map((productId) => [productId, this.of(contactId).filter((row) => row.productId === productId).length] as const);
    return Promise.resolve(new Map(counts.filter(([, count]) => count > 0)));
  }

  erase(contactId: string, productId: string): Promise<number> {
    const theirs = this.of(contactId).filter((row) => row.productId === canonicalUuid(productId));
    for (const { id } of theirs) this.rows.delete(id);
    return Promise.resolve(theirs.length);
  }

  private of(contactId: string): CertificateSnapshot[] {
    return this.rows.values().filter((row) => row.contactId === canonicalUuid(contactId));
  }

  private found(row: CertificateSnapshot | undefined): Option<Certificate> {
    return row === undefined ? None : Some(Certificate.fromSnapshot(row));
  }
}
