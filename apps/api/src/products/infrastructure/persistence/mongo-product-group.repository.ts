import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import { CustomerIssuerTakenError } from '../../domain/product.errors.js';
import type { StoredCustomerIdentity } from '../../domain/product.js';
import { ProductGroup } from '../../domain/product-group.js';
import type { ProductGroupRepository } from '../../domain/product-group.repository.js';
import type { CustomerIdentityDoc, WidgetAppearanceDoc } from './product.schema.js';
import type { ProductGroupDoc } from './product-group.schema.js';

/** The identity as stored, read as a product's is: only the public members of each key, and any member a document lacks as its empty value. */
const identityOf = (doc: CustomerIdentityDoc | null | undefined): StoredCustomerIdentity | null =>
  doc === null || doc === undefined
    ? null
    : {
        issuer: doc.issuer,
        jwksUri: doc.jwksUri ?? null,
        publicKeys: (doc.publicKeys ?? []).map(({ kid, kty, crv, x, y, n, e }) => ({ kid, kty, ...(crv == null ? {} : { crv }), ...(x == null ? {} : { x }), ...(y == null ? {} : { y }), ...(n == null ? {} : { n }), ...(e == null ? {} : { e }) })),
        algorithms: [...(doc.algorithms ?? [])],
        allowedOrigins: [...(doc.allowedOrigins ?? [])],
      };

/** `jwksUri: null` and `publicKeys: []` are written, never left out: a replaced identity must not keep the other key source. */
const identityDocOf = (identity: StoredCustomerIdentity | null): CustomerIdentityDoc | null =>
  identity === null
    ? null
    : { issuer: identity.issuer, jwksUri: identity.jwksUri, publicKeys: identity.publicKeys.map((key) => ({ ...key })), algorithms: [...identity.algorithms], allowedOrigins: [...identity.allowedOrigins] };

/** Stored options are what the kernel parser produced; parsed again on read, so anything else is corruption, not inheritance (as for a product, ADR-0107). */
const widgetAppearanceOf = (doc: WidgetAppearanceDoc | null | undefined): WidgetAppearanceOptions | null => {
  if (doc === null || doc === undefined) return null;
  const parsed = parseWidgetAppearance(doc);
  if (parsed.isErr()) throw new Error('The product group has a corrupt widget appearance');
  return parsed.unwrap();
};

/** The parsed options as plain nested values: colours as `#rrggbb` text, logos as their reference text. */
const widgetAppearanceDocOf = (options: WidgetAppearanceOptions | null): WidgetAppearanceDoc | null => (options === null ? null : (JSON.parse(JSON.stringify(options)) as WidgetAppearanceDoc));

const groupOf = (doc: ProductGroupDoc): ProductGroup =>
  ProductGroup.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    name: doc.name,
    members: (doc.members ?? []).map((id) => fromBinary(id)),
    customerIdentity: identityOf(doc.customerIdentity),
    widgetAppearance: widgetAppearanceOf(doc.widgetAppearance),
    aliases: (doc.aliases ?? []).map((alias) => ({ id: fromBinary(alias.id), productId: fromBinary(alias.productId), topicId: fromBinary(alias.topicId), label: alias.label })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });

/** ADR-0116: the product groups of the organization, in a tenant-scoped collection (ADR-0030). */
export class MongoProductGroupRepository implements ProductGroupRepository {
  constructor(
    private readonly groups: TenantScopedCollection<ProductGroupDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3, ADR-0116 §1): the tenant of the group, its widget's origins and its customer issuer, unique among products and groups. */
    private readonly directory: Pick<DirectoryWriter, 'recordGroup' | 'forgetGroup'>,
  ) {}

  async findById(id: string): Promise<Option<ProductGroup>> {
    const doc = await this.groups.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(groupOf(doc));
  }

  /** On the `{ tenantId, _id }` index: ids are time-ordered, so ascending ids are the groups oldest first. */
  async findAll(): Promise<readonly ProductGroup[]> {
    const docs = await this.groups.find({}, { sort: { _id: 1 } });
    return docs.map(groupOf);
  }

  /** The group and its directory entry in one unit of work: neither exists without the other. */
  async save(group: ProductGroup): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> {
    if (group.isDeleted) return this.remove(group);
    const s = group.toSnapshot();
    return this.writer.atomically(async (): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> => {
      const saved = await this.writer.saveAggregate(this.groups, group, {
        aggregateType: 'ProductGroup',
        document: {
          _id: toBinary(s.id),
          name: s.name,
          members: s.members.map((id) => toBinary(id)),
          customerIdentity: identityDocOf(s.customerIdentity),
          widgetAppearance: widgetAppearanceDocOf(s.widgetAppearance),
          aliases: s.aliases.map((alias) => ({ id: toBinary(alias.id), productId: toBinary(alias.productId), topicId: toBinary(alias.topicId), label: alias.label })),
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        },
      });
      if (saved.isErr()) return saved;
      const recorded = await this.directory.recordGroup({ groupId: s.id, allowedOrigins: s.customerIdentity?.allowedOrigins ?? [], issuer: s.customerIdentity?.issuer ?? null });
      // ADR-0116 §1: one issuer belongs to one product or group in the whole installation; the directory's unique key decides, also under a race.
      return recorded === 'ISSUER_TAKEN' ? Err(new CustomerIssuerTakenError()) : Ok(undefined);
    });
  }

  /** The document goes, conditional on the version it was loaded with, with its directory entry (and its issuer) and its event, in one unit of work: a delete that fails leaves all three. */
  private async remove(group: ProductGroup): Promise<Result<void, ConcurrencyError>> {
    const events = group.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.groups.deleteOne({ _id: toBinary(group.id), version: group.version });
      if (deletedCount === 0) return Err(new ConcurrencyError('ProductGroup', group.id));
      await this.directory.forgetGroup(group.id);
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) group.acknowledgeEvents(events);
    return outcome;
  }
}
