import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { AcademyPortalDomainTakenError } from '../../domain/academy-portal.errors.js';
import { AcademyPortal } from '../../domain/academy-portal.js';
import type { AcademyPortalOwner, PortalText } from '../../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../../domain/academy-portal.repository.js';
import type { AcademyPortalDoc } from './academy-portal.schema.js';

const idOf = (owner: AcademyPortalOwner): string => owner.productId ?? owner.groupId;

/** Field by field, so that what the database hands back is what the domain wrote, in its order. */
const textOf = ({ es, en }: PortalText): PortalText => ({ es, en });

function toDomain({ _id, version, owner, enabled, onSince, name, domain, accountName, signInUrl, language, welcome, links, headerColor = null, updatedAt, updatedBy }: AcademyPortalDoc): AcademyPortal {
  const id = fromBinary(_id);
  return AcademyPortal.fromSnapshot({
    owner: owner === 'PRODUCT' ? { productId: id } : { groupId: id },
    version,
    on: enabled,
    onSince,
    name,
    domain,
    accountName,
    signInUrl,
    language,
    welcome: { title: textOf(welcome.title), text: textOf(welcome.text) },
    links: links.map(({ label, url }) => ({ label: textOf(label), url })),
    headerColor,
    updatedAt,
    updatedBy: updatedBy === null ? null : fromBinary(updatedBy),
  });
}

/** `academy_portals` (ADR-0176 §1) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoAcademyPortalRepository implements AcademyPortalRepository {
  constructor(
    private readonly portals: TenantScopedCollection<AcademyPortalDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async of(owner: AcademyPortalOwner): Promise<AcademyPortal> {
    const id = canonicalUuid(idOf(owner));
    const doc = id === undefined ? null : await this.portals.findOne({ _id: toBinary(id) }); // BSON UUIDs would throw on what is not one
    if (doc !== null) return toDomain(doc);
    return AcademyPortal.initial(id === undefined ? owner : owner.productId === undefined ? { groupId: id } : { productId: id });
  }

  async atDomain(domain: string): Promise<Option<AcademyPortal>> {
    const doc = await this.portals.findOne({ domain, enabled: true });
    return doc === null ? None : Some(toDomain(doc));
  }

  async takenDomains(): Promise<ReadonlyMap<string, string>> {
    const docs = await this.portals.find({ enabled: true }, { projection: { domain: 1 } });
    return new Map(docs.flatMap(({ _id, domain }) => (domain === null ? [] : [[domain, fromBinary(_id)] as const])));
  }

  async save(portal: AcademyPortal): Promise<Result<void, ConcurrencyError | AcademyPortalDomainTakenError>> {
    const { owner, on, onSince, name, domain, accountName, signInUrl, language, welcome, links, headerColor, updatedAt, updatedBy } = portal.toSnapshot();
    if (updatedAt === null) throw new Error('Nobody changed this portal: there is nothing to keep');
    try {
      return await this.writer.saveAggregate(this.portals, portal, {
        aggregateType: 'AcademyPortal',
        document: {
          _id: toBinary(portal.id),
          owner: owner.productId === undefined ? 'GROUP' : 'PRODUCT',
          enabled: on,
          onSince,
          name, domain, accountName, signInUrl, language, welcome, links, headerColor,
          updatedAt,
          updatedBy: updatedBy === null ? null : toBinary(updatedBy),
        },
      });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'domain')) return Err(new AcademyPortalDomainTakenError());
      throw error;
    }
  }

  async forget(owner: AcademyPortalOwner): Promise<void> {
    const id = canonicalUuid(idOf(owner));
    if (id !== undefined) await this.portals.deleteMany({ _id: toBinary(id) });
  }
}
