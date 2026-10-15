import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { StoredCustomerIdentity } from '../../domain/product.js';
import { SLA_PRIORITIES } from '../../domain/product-sla.js';
import type { CustomerSlaTarget, LevelSlaTarget, ProductSlaSettings, SlaPriority } from '../../domain/product-sla.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import { PREFIX_INDEX_KEY } from './product.schema.js';
import type { ProductDoc, SlaDoc, SlaTargetsDoc } from './product.schema.js';
import type { CustomerLanguage, SenderNameOption } from '../../../shared/kernel/reply-settings.js';

/** The identity of a stored product; a document of before ADR-0044 has a key set URL and no keys. Only the public members of each key are read back. */
const identityOf = (doc: ProductDoc['customerIdentity'] | undefined): StoredCustomerIdentity | null =>
  doc === null || doc === undefined
    ? null
    : {
        issuer: doc.issuer,
        jwksUri: doc.jwksUri ?? null,
        publicKeys: (doc.publicKeys ?? []).map(({ kid, kty, crv, x, y, n, e }) => ({ kid, kty, ...(crv == null ? {} : { crv }), ...(x == null ? {} : { x }), ...(y == null ? {} : { y }), ...(n == null ? {} : { n }), ...(e == null ? {} : { e }) })),
        algorithms: [...doc.algorithms],
        allowedOrigins: [...(doc.allowedOrigins ?? [])],
      };

const targetsOf = <T>(doc: SlaTargetsDoc<T>, copy: (target: T) => T): Record<SlaPriority, T> =>
  Object.fromEntries(SLA_PRIORITIES.map((priority) => [priority, copy(doc[priority] as T)])) as Record<SlaPriority, T>;
const customerTarget = (t: CustomerSlaTarget): CustomerSlaTarget => ({ firstResponseMinutes: t.firstResponseMinutes, resolutionMinutes: t.resolutionMinutes });
const levelTarget = (t: LevelSlaTarget): LevelSlaTarget => ({ takeMinutes: t.takeMinutes, resolveMinutes: t.resolveMinutes });

/** The SLA as stored (ADR-0058); `null` for a product stored before it. Written from validated settings, so it is read back member by member, not re-validated. */
const slaOf = (doc: SlaDoc | null | undefined): ProductSlaSettings | null =>
  doc === null || doc === undefined
    ? null
    : {
        enabled: doc.enabled,
        pauseOnHold: doc.pauseOnHold,
        calendar: {
          timeZone: doc.calendar.timeZone,
          weeklySchedule: Object.fromEntries(Object.entries(doc.calendar.weeklySchedule).map(([day, intervals]) => [day, intervals.map(({ start, end }) => ({ start, end }))])),
          holidays: [...doc.calendar.holidays],
        },
        customerTargets: targetsOf(doc.customerTargets, customerTarget),
        defaultLevelTargets: targetsOf(doc.defaultLevelTargets, levelTarget),
        levelTargets: doc.levelTargets.map((row) => ({ level: row.level, targets: targetsOf(row.targets, levelTarget) })),
      };

const slaDocOf = (sla: ProductSlaSettings | null): SlaDoc | null =>
  sla === null
    ? null
    : {
        enabled: sla.enabled,
        pauseOnHold: sla.pauseOnHold,
        calendar: {
          timeZone: sla.calendar.timeZone,
          weeklySchedule: Object.fromEntries(Object.entries(sla.calendar.weeklySchedule).map(([day, intervals]) => [day, (intervals ?? []).map(({ start, end }) => ({ start, end }))])),
          holidays: [...sla.calendar.holidays],
        },
        customerTargets: targetsOf(sla.customerTargets, customerTarget),
        defaultLevelTargets: targetsOf(sla.defaultLevelTargets, levelTarget),
        levelTargets: sla.levelTargets.map((row) => ({ level: row.level, targets: targetsOf(row.targets, levelTarget) })),
      };

export class MongoProductRepository implements ProductRepository {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the tenant of the product, what the widget's preflight asks, and its customer issuer, unique in the installation. */
    private readonly directory: Pick<DirectoryWriter, 'recordProduct'>,
  ) {}

  async findById(id: string): Promise<Option<Product>> {
    const doc = await this.products.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(Product.fromSnapshot({
      id: fromBinary(doc._id),
      version: doc.version,
      name: doc.name,
      prefix: doc.prefix,
      active: doc.active,
      customerIdentity: identityOf(doc.customerIdentity),
      replySettings:
        doc.replySettings === null || doc.replySettings === undefined
          ? null
          : {
              undoWindowSeconds: doc.replySettings.undoWindowSeconds,
              senderName: doc.replySettings.senderName as SenderNameOption,
              signature: doc.replySettings.signature ?? null,
              customerLanguage: doc.replySettings.customerLanguage as CustomerLanguage,
            },
      acknowledgement: doc.acknowledgement === null || doc.acknowledgement === undefined ? null : { enabled: doc.acknowledgement.enabled, template: doc.acknowledgement.template ?? null },
      escalationNotice: doc.escalationNotice === null || doc.escalationNotice === undefined ? null : { enabled: doc.escalationNotice.enabled, template: doc.escalationNotice.template ?? null },
      sla: slaOf(doc.sla),
    }));
  }

  async save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    const s = product.toSnapshot();
    try {
      // The product and its directory entry in one unit of work: neither exists without the other.
      return await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> => {
        const saved = await this.writer.saveAggregate(this.products, product, {
          aggregateType: 'Product',
          // jwksUri null and publicKeys [] are written, never left out: an update that left a field out would keep the other key source.
          document: { _id: toBinary(s.id), name: s.name, prefix: s.prefix, active: s.active, customerIdentity: s.customerIdentity === null ? null : { ...s.customerIdentity, publicKeys: s.customerIdentity.publicKeys.map((key) => ({ ...key })) }, replySettings: s.replySettings === null ? null : { ...s.replySettings }, acknowledgement: s.acknowledgement === null ? null : { ...s.acknowledgement }, escalationNotice: s.escalationNotice === null ? null : { ...s.escalationNotice }, sla: slaDocOf(s.sla) },
        });
        if (saved.isErr()) return saved;
        const recorded = await this.directory.recordProduct({
          productId: s.id,
          active: s.active,
          allowedOrigins: s.customerIdentity?.allowedOrigins ?? [],
          issuer: s.customerIdentity?.issuer ?? null,
        });
        // ADR-0030 §6: one issuer belongs to one product in the whole installation; the directory's unique key decides, also under a race.
        return recorded === 'ISSUER_TAKEN' ? Err(new CustomerIssuerTakenError()) : Ok(undefined);
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the prefix index means.
      if (isDuplicateKeyOn(error, ...(Object.keys(PREFIX_INDEX_KEY) as [string, ...string[]]))) return Err(new ProductPrefixTakenError(s.prefix));
      throw error;
    }
  }
}
