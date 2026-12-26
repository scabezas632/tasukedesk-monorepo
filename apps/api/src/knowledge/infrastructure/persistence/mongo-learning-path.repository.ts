import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { LearningPathRepository, PublishedPath } from '../../domain/learning-path.repository.js';
import { LearningPath, LearningPathStatus } from '../../domain/learning-path.js';
import type { LearningPathContent, LearningPathSnapshot } from '../../domain/learning-path.js';
import type { LearningPathDoc } from './learning-path.schema.js';

const agentToDoc = (agentId: string | null): Binary | null => (agentId === null ? null : toBinary(agentId));
const agentOf = (value: Binary | null): string | null => (value === null ? null : fromBinary(value));
const contentOf = ({ title, description, articleIds, certificate, language = ARTICLE_LANGUAGES[0], translations = [] }: Pick<LearningPathDoc, keyof LearningPathContent>): LearningPathContent => ({
  title,
  description,
  articleIds: articleIds.map(fromBinary),
  certificate,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description })),
});

const snapshotOf = (doc: LearningPathDoc): LearningPathSnapshot => ({
  id: fromBinary(doc._id),
  version: doc.version,
  productId: fromBinary(doc.productId),
  status: doc.status,
  content: contentOf(doc),
  createdAt: doc.createdAt,
  createdBy: agentOf(doc.createdBy),
  updatedAt: doc.updatedAt,
  updatedBy: agentOf(doc.updatedBy),
});

const toDocument = ({ content, ...s }: LearningPathSnapshot): Omit<LearningPathDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productId: toBinary(s.productId),
  status: s.status,
  title: content.title,
  description: content.description,
  articleIds: content.articleIds.map(toBinary),
  certificate: content.certificate,
  language: content.language,
  translations: content.translations.map((translation) => ({ ...translation })),
  createdAt: s.createdAt,
  createdBy: agentToDoc(s.createdBy),
  updatedAt: s.updatedAt,
  updatedBy: agentToDoc(s.updatedBy),
});

/** `learning_paths` (ADR-0170 §5) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoLearningPathRepository implements LearningPathRepository {
  constructor(
    private readonly paths: TenantScopedCollection<LearningPathDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<LearningPath>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.paths.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(LearningPath.fromSnapshot(snapshotOf(doc)));
  }

  save(path: LearningPath): Promise<Result<void, ConcurrencyError>> {
    return this.writer.saveAggregate(this.paths, path, { aggregateType: 'LearningPath', document: toDocument(path.toSnapshot()) });
  }

  async countByProduct(productId: string): Promise<number> {
    const product = canonicalUuid(productId);
    return product === undefined ? 0 : this.paths.countDocuments({ productId: toBinary(product) });
  }

  async listByProduct(productId: string): Promise<readonly LearningPathSnapshot[]> {
    const product = canonicalUuid(productId);
    return product === undefined ? [] : (await this.paths.find({ productId: toBinary(product) }, { sort: { updatedAt: -1, _id: -1 } })).map(snapshotOf);
  }

  async listPublished(productIds: readonly string[]): Promise<readonly PublishedPath[]> {
    const docs = await this.paths.find({ productId: { $in: productIds.map(toBinary) }, status: LearningPathStatus.PUBLISHED });
    return docs.map((doc) => ({ id: fromBinary(doc._id), productId: fromBinary(doc.productId), ...contentOf(doc) }));
  }
}
