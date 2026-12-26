import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CertificateRepository } from '../../domain/certificate.repository.js';
import { Certificate } from '../../domain/certificate.js';
import type { CertificateSnapshot } from '../../domain/certificate.js';
import type { CertificateDoc } from './certificate.schema.js';

const snapshotOf = ({ _id, productId, contactId, subjectId, pii, annulment, link, ...doc }: CertificateDoc): CertificateSnapshot => ({
  id: fromBinary(_id),
  version: doc.version,
  productId: fromBinary(productId),
  contactId: fromBinary(contactId),
  kind: doc.kind,
  subjectId: fromBinary(subjectId),
  name: pii.name,
  title: doc.title,
  academyName: doc.academyName,
  signature: doc.signature == null ? null : { name: doc.signature.name, role: doc.signature.role },
  examNumber: doc.examNumber,
  earnedAt: doc.earnedAt,
  earnedOn: doc.earnedOn,
  issuedAt: doc.issuedAt,
  annulment: annulment === null ? null : { at: annulment.at, by: annulment.by === null ? null : fromBinary(annulment.by), reason: annulment.reason },
  link: link === null ? null : { code: link.code, shared: link.shared },
});

const toDocument = ({ id, productId, contactId, kind, subjectId, name, title, academyName, signature, examNumber, earnedAt, earnedOn, issuedAt, annulment, link }: CertificateSnapshot): Omit<CertificateDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(id),
  productId: toBinary(productId),
  contactId: toBinary(contactId),
  kind,
  subjectId: toBinary(subjectId),
  title,
  academyName,
  signature: signature === null ? null : { ...signature },
  examNumber,
  earnedAt,
  earnedOn,
  issuedAt,
  pii: { name },
  annulment: annulment === null ? null : { at: annulment.at, by: annulment.by === null ? null : toBinary(annulment.by), reason: annulment.reason },
  link: link === null ? null : { ...link },
});

/** `certificates` (ADR-0170 §7) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoCertificateRepository implements CertificateRepository {
  constructor(
    private readonly certificates: TenantScopedCollection<CertificateDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Certificate>> {
    const canonical = canonicalUuid(id);
    return canonical === undefined ? None : this.found({ _id: toBinary(canonical) }); // BSON UUIDs would throw on what is not one
  }

  async findOf(contactId: string, subjectId: string): Promise<Option<Certificate>> {
    const [contact, subject] = [canonicalUuid(contactId), canonicalUuid(subjectId)];
    return contact === undefined || subject === undefined ? None : this.found({ contactId: toBinary(contact), subjectId: toBinary(subject) });
  }

  findByCode(code: string): Promise<Option<Certificate>> {
    return this.found({ 'link.code': code });
  }

  async save(certificate: Certificate): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.certificates, certificate, { aggregateType: 'Certificate', document: toDocument(certificate.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'contactId', 'subjectId')) return Err(new ConcurrencyError('Certificate', certificate.id));
      throw error;
    }
  }

  async listOf(contactId: string, productIds: readonly string[]): Promise<readonly CertificateSnapshot[]> {
    return (await this.certificates.find({ contactId: toBinary(contactId), productId: { $in: productIds.map(toBinary) } })).map(snapshotOf);
  }

  async ofPeople(subjectId: string, contactIds: readonly string[]): Promise<ReadonlyMap<string, CertificateSnapshot>> {
    const docs = await this.certificates.find({ subjectId: toBinary(subjectId), contactId: { $in: contactIds.map(toBinary) } });
    return new Map(docs.map((doc) => [fromBinary(doc.contactId), snapshotOf(doc)]));
  }

  async countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const contact = canonicalUuid(contactId);
    if (contact === undefined) return new Map();
    const counts = new Map<string, number>();
    for (const { productId } of await this.certificates.find({ contactId: toBinary(contact), productId: { $in: productIds.map(toBinary) } }, { projection: { productId: 1 } })) {
      counts.set(fromBinary(productId), (counts.get(fromBinary(productId)) ?? 0) + 1);
    }
    return counts;
  }

  async erase(contactId: string, productId: string): Promise<number> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return 0;
    return (await this.certificates.deleteMany({ contactId: toBinary(contact), productId: toBinary(product) })).deletedCount;
  }

  private async found(filter: { readonly _id: Binary } | { readonly contactId: Binary; readonly subjectId: Binary } | { readonly 'link.code': string }): Promise<Option<Certificate>> {
    const doc = await this.certificates.findOne(filter);
    return doc === null ? None : Some(Certificate.fromSnapshot(snapshotOf(doc)));
  }
}
