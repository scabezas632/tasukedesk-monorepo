import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleFileKind } from '../../domain/article-file.js';
import type { ArticleHead, ArticleListRow, ArticleRepository, ArticleVersion, ArticleVersionRepository, SuggestableArticle } from '../../domain/article.repository.js';
import { Article, articleFileIdsOf } from '../../domain/article.js';
import type { ArticleContent, ArticleSnapshot, PublishedArticle } from '../../domain/article.js';
import type { ArticleContentDoc, ArticleDoc, ArticleVersionDoc, PublishedArticleDoc } from './article.schema.js';

const agentToDoc = (agentId: string | null): Binary | null => (agentId === null ? null : toBinary(agentId));
const agentOf = (value: Binary | null): string | null => (value === null ? null : fromBinary(value));

const headOf = (doc: Pick<ArticleContentDoc, 'title' | 'summary' | 'topicIds' | 'language'>): ArticleHead => ({ title: doc.title, summary: doc.summary, topicIds: doc.topicIds.map(fromBinary), language: doc.language });
const contentOf = (doc: ArticleContentDoc): ArticleContent => ({ ...headOf(doc), text: doc.text });
const contentToDoc = (content: ArticleContent): ArticleContentDoc => {
  const { image, video } = articleFileIdsOf(content.text);
  return { title: content.title, summary: content.summary, text: content.text, topicIds: content.topicIds.map(toBinary), language: content.language, imageIds: image.map(toBinary), videoIds: video.map(toBinary) };
};

/** Where a content says which files of a kind it shows. */
const NAMED_AT = { image: 'imageIds', video: 'videoIds' } as const satisfies Record<ArticleFileKind, keyof ArticleContentDoc>;

/** Of the files asked for, those these contents name. */
const namedIn = (contents: ReadonlyArray<ArticleContentDoc | null | undefined>, kind: ArticleFileKind, asked: readonly string[]): readonly string[] => {
  const named = new Set(contents.flatMap((content) => content?.[NAMED_AT[kind]] ?? []).map(fromBinary));
  return asked.filter((id) => named.has(id));
};
const canonicalIds = (ids: readonly string[]): string[] => ids.map(canonicalUuid).filter((id) => id !== undefined);

const publicationOf = (doc: PublishedArticleDoc): Omit<PublishedArticle, 'content'> => ({ number: doc.number, publishedAt: doc.publishedAt, publishedBy: agentOf(doc.publishedBy) });
const publishedOf = (doc: PublishedArticleDoc): PublishedArticle => ({ ...publicationOf(doc), content: contentOf(doc.content) });
const publishedToDoc = (published: PublishedArticle): PublishedArticleDoc => ({ number: published.number, content: contentToDoc(published.content), publishedAt: published.publishedAt, publishedBy: agentToDoc(published.publishedBy) });

const toAggregate = (doc: ArticleDoc): Article =>
  Article.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    status: doc.status,
    draft: doc.draft === null ? null : contentOf(doc.draft),
    published: doc.published === null ? null : publishedOf(doc.published),
    lastNumber: doc.lastNumber,
    mattersSince: doc.mattersSince,
    ownerId: agentOf(doc.ownerId),
    reviewOn: doc.reviewOn,
    createdAt: doc.createdAt,
    createdBy: agentOf(doc.createdBy),
    updatedAt: doc.updatedAt,
    updatedBy: agentOf(doc.updatedBy),
  });

const toDocument = (s: ArticleSnapshot): Omit<ArticleDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productId: toBinary(s.productId),
  status: s.status,
  draft: s.draft === null ? null : contentToDoc(s.draft),
  published: s.published === null ? null : publishedToDoc(s.published),
  lastNumber: s.lastNumber,
  mattersSince: s.mattersSince,
  ownerId: agentToDoc(s.ownerId),
  reviewOn: s.reviewOn,
  createdAt: s.createdAt,
  createdBy: agentToDoc(s.createdBy),
  updatedAt: s.updatedAt,
  updatedBy: agentToDoc(s.updatedBy),
});

/** `articles` (ADR-0170 §1) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoArticleRepository implements ArticleRepository {
  constructor(
    private readonly articles: TenantScopedCollection<ArticleDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Article>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.articles.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(article: Article): Promise<Result<void, ConcurrencyError>> {
    return this.writer.saveAggregate(this.articles, article, { aggregateType: 'Article', document: toDocument(article.toSnapshot()) });
  }

  async countByProduct(productId: string): Promise<number> {
    const product = canonicalUuid(productId);
    return product === undefined ? 0 : this.articles.countDocuments({ productId: toBinary(product) });
  }

  async listByProduct(productId: string): Promise<readonly ArticleListRow[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.articles.find({ productId: toBinary(product) }, { projection: { 'draft.text': 0, 'published.content.text': 0 }, sort: { updatedAt: -1, _id: -1 } });
    return docs.map((doc) => ({
      id: fromBinary(doc._id),
      productId: product,
      status: doc.status,
      draft: doc.draft === null ? null : headOf(doc.draft),
      published: doc.published === null ? null : { ...publicationOf(doc.published), content: headOf(doc.published.content) },
      ownerId: agentOf(doc.ownerId),
      reviewOn: doc.reviewOn,
      updatedAt: doc.updatedAt,
      updatedBy: agentOf(doc.updatedBy),
    }));
  }

  async listPublished(productId: string): Promise<readonly SuggestableArticle[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.articles.find({ productId: toBinary(product), status: 'PUBLISHED' }, { projection: { reviewOn: 1, mattersSince: 1, 'published.number': 1, 'published.publishedAt': 1, 'published.content.title': 1, 'published.content.summary': 1, 'published.content.topicIds': 1, 'published.content.language': 1 } });
    return docs.flatMap(({ _id, published, mattersSince, reviewOn }) => (published === null || reviewOn === null ? [] : [{ id: fromBinary(_id), number: published.number, mattersSince, ...headOf(published.content), publishedAt: published.publishedAt, reviewOn }]));
  }

  async publishedContents(productId: string, articleIds: readonly string[]): ReturnType<ArticleRepository['publishedContents']> {
    const [product, asked] = [canonicalUuid(productId), canonicalIds(articleIds)];
    if (product === undefined || asked.length === 0) return [];
    const docs = await this.articles.find({ _id: { $in: asked.map(toBinary) }, productId: toBinary(product), status: 'PUBLISHED' }, { projection: { published: 1 } });
    return docs.flatMap(({ _id, published }) => (published === null ? [] : [{ id: fromBinary(_id), number: published.number, content: contentOf(published.content) }]));
  }

  async idsNamingTopic(productId: string, topicId: string): Promise<readonly string[]> {
    const [product, topic] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || topic === undefined) return [];
    const named = toBinary(topic);
    const docs = await this.articles.find({ productId: toBinary(product), $or: [{ 'draft.topicIds': named }, { 'published.content.topicIds': named }] }, { projection: { _id: 1 } });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async publishesFile(productId: string, kind: ArticleFileKind, fileId: string): Promise<boolean> {
    const [product, file] = [canonicalUuid(productId), canonicalUuid(fileId)];
    if (product === undefined || file === undefined) return false;
    return (await this.articles.findOne({ productId: toBinary(product), [`published.content.${NAMED_AT[kind]}`]: toBinary(file) }, { projection: { _id: 1 } })) !== null;
  }

  async filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]> {
    const [product, asked] = [canonicalUuid(productId), canonicalIds(fileIds)];
    if (product === undefined || asked.length === 0) return [];
    const [among, inDraft, inPublished] = [{ $in: asked.map(toBinary) }, `draft.${NAMED_AT[kind]}`, `published.content.${NAMED_AT[kind]}`];
    const docs = await this.articles.find({ productId: toBinary(product), $or: [{ [inDraft]: among }, { [inPublished]: among }] }, { projection: { [inDraft]: 1, [inPublished]: 1 } });
    return namedIn(docs.flatMap((doc) => [doc.draft, doc.published?.content]), kind, asked);
  }
}

/** `article_versions`: every version that was published. The unique index refuses a number twice, which no use case asks for: a fault. */
export class MongoArticleVersionRepository implements ArticleVersionRepository {
  constructor(private readonly versions: TenantScopedCollection<ArticleVersionDoc>) {}

  add(version: ArticleVersion): Promise<void> {
    return this.versions.create([{ articleId: toBinary(version.articleId), productId: toBinary(version.productId), ...publishedToDoc(version) }]);
  }

  async listOf(articleId: string): ReturnType<ArticleVersionRepository['listOf']> {
    const id = canonicalUuid(articleId);
    if (id === undefined) return [];
    const docs = await this.versions.find({ articleId: toBinary(id) }, { projection: { 'content.text': 0 }, sort: { number: -1 } });
    return docs.map((doc) => ({ articleId: id, productId: fromBinary(doc.productId), ...publicationOf(doc), content: headOf(doc.content) }));
  }

  async find(articleId: string, number: number): Promise<Option<ArticleVersion>> {
    const id = canonicalUuid(articleId);
    const doc = id === undefined ? null : await this.versions.findOne({ articleId: toBinary(id), number });
    return doc === null ? None : Some({ articleId: fromBinary(doc.articleId), productId: fromBinary(doc.productId), ...publishedOf(doc) });
  }

  async filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]> {
    const [product, asked, at] = [canonicalUuid(productId), canonicalIds(fileIds), `content.${NAMED_AT[kind]}`];
    if (product === undefined || asked.length === 0) return [];
    const docs = await this.versions.find({ productId: toBinary(product), [at]: { $in: asked.map(toBinary) } }, { projection: { [at]: 1 } });
    return namedIn(docs.map((doc) => doc.content), kind, asked);
  }
}
