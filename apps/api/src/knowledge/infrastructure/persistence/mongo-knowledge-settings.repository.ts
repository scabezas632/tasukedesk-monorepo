import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CertificateSettings } from '../../domain/certificate-design.js';
import { KnowledgeSettings } from '../../domain/knowledge-settings.js';
import type { KnowledgeSettingsRepository } from '../../domain/knowledge-settings.repository.js';
import type { KnowledgeSettingsDoc } from './knowledge-settings.schema.js';

/** Field by field, so that what the database hands back is what the domain wrote, in its order. */
const certificateOf = ({ header, frame, medal, title, signature }: CertificateSettings): CertificateSettings => ({
  header,
  frame,
  medal,
  title: { es: title.es, en: title.en },
  signature: signature === null ? null : { name: signature.name, role: signature.role },
});

/** `knowledge_settings` (ADR-0170 §4) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoKnowledgeSettingsRepository implements KnowledgeSettingsRepository {
  constructor(
    private readonly settings: TenantScopedCollection<KnowledgeSettingsDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async of(productId: string): Promise<KnowledgeSettings> {
    const id = canonicalUuid(productId);
    const doc = id === undefined ? null : await this.settings.findOne({ _id: toBinary(id) }); // BSON UUIDs would throw on what is not one
    if (doc === null) return KnowledgeSettings.initial(id ?? productId);
    const { version, suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress = false, certificate = null, updatedAt, updatedBy } = doc;
    return KnowledgeSettings.fromSnapshot({ productId: fromBinary(doc._id), version, suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress, certificate: certificate === null ? null : certificateOf(certificate), updatedAt, updatedBy: updatedBy === null ? null : fromBinary(updatedBy) });
  }

  async academyNames(productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const docs = await this.settings.find({ _id: { $in: productIds.map(toBinary) } }, { projection: { academyName: 1 } });
    return new Map(docs.flatMap(({ _id, academyName }) => (academyName === null ? [] : [[fromBinary(_id), academyName] as const])));
  }

  async showingCompanyProgress(productIds: readonly string[]): Promise<readonly string[]> {
    const docs = await this.settings.find({ _id: { $in: productIds.map(toBinary) }, showsCompanyProgress: true }, { projection: { _id: 1 } });
    return docs.map(({ _id }) => fromBinary(_id));
  }

  save(settings: KnowledgeSettings): Promise<Result<void, ConcurrencyError>> {
    const { productId, suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress, certificate, updatedAt, updatedBy } = settings.toSnapshot();
    if (updatedAt === null) throw new Error('Nobody changed these settings: there is nothing to keep');
    return this.writer.saveAggregate(this.settings, settings, {
      aggregateType: 'KnowledgeSettings',
      document: { _id: toBinary(productId), suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress, certificate, updatedAt, updatedBy: updatedBy === null ? null : toBinary(updatedBy) },
    });
  }
}
