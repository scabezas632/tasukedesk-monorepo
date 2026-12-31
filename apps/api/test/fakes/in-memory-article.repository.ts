import type { ArticleFileKind } from '../../src/knowledge/domain/article-file.js';
import { Article, articleFileIdsOf } from '../../src/knowledge/domain/article.js';
import type { ArticleContent, ArticleSnapshot } from '../../src/knowledge/domain/article.js';
import type { TranslationContent } from '../../src/knowledge/domain/article-translation.js';
import type { ArticleHead, ArticleListRow, ArticleRepository, ArticleVersion, ArticleVersionRepository } from '../../src/knowledge/domain/article.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const headOf = ({ title, summary, topicIds, language, video }: ArticleContent): ArticleHead => ({ title, summary, topicIds: [...topicIds], language, video });

/** Of the files asked for, those these contents name. */
const namedIn = (contents: ReadonlyArray<TranslationContent | null | undefined>, kind: ArticleFileKind, asked: readonly string[]): readonly string[] => {
  const named = new Set(contents.flatMap((content) => articleFileIdsOf(content ?? { text: '' })[kind]));
  return asked.filter((id) => named.has(id));
};

/** Same contract as the Mongo repository: a write conditional on the version. */
export class InMemoryArticleRepository implements ArticleRepository {
  private readonly rows = new TenantRows<ArticleSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Every article whose published text was asked for, in order. */
  readonly textsRead: string[] = [];

  findById(id: string): Promise<Option<Article>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(Article.fromSnapshot(row)));
  }

  save(article: Article): Promise<Result<void, ConcurrencyError>> {
    const snapshot = article.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Article', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...article.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  countByProduct(productId: string): Promise<number> {
    return Promise.resolve(this.of(productId).length);
  }

  listByProduct(productId: string): Promise<readonly ArticleListRow[]> {
    const rows = this.of(productId).map(({ id, productId: product, status, ownerId, reviewOn, updatedAt, updatedBy, draft, published, translations }): ArticleListRow => ({
      id,
      productId: product,
      status,
      ownerId,
      reviewOn,
      updatedAt,
      updatedBy,
      draft: draft === null ? null : headOf(draft),
      published: published === null ? null : { ...published, content: headOf(published.content) },
      translations: translations.map((translation) => ({ language: translation.language, basedOn: translation.basedOn, hasDraft: translation.draft !== null, published: translation.published === null ? null : { number: translation.published.number } })),
    }));
    return Promise.resolve(rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || (a.id < b.id ? 1 : -1)));
  }

  listPublished(productId: string): ReturnType<ArticleRepository['listPublished']> {
    return Promise.resolve(
      this.of(productId).flatMap(({ id, published, mattersSince, reviewOn, translations }) =>
        published === null || reviewOn === null
          ? []
          : [
              {
                id,
                number: published.number,
                mattersSince,
                ...headOf(published.content),
                publishedAt: published.publishedAt,
                reviewOn,
                translations: translations.flatMap(({ language, mattersSince: since, published: text }) => (text === null ? [] : [{ language, number: text.number, mattersSince: since, title: text.content.title, summary: text.content.summary }])),
              },
            ],
      ),
    );
  }

  publishedContents(productId: string, articleIds: readonly string[]): ReturnType<ArticleRepository['publishedContents']> {
    const asked = new Set(articleIds.map((id) => canonicalUuid(id)));
    this.textsRead.push(...this.of(productId).filter((row) => asked.has(row.id)).map((row) => row.id));
    return Promise.resolve(
      this.of(productId).flatMap(({ id, published, translations }) => {
        if (published === null || !asked.has(id)) return [];
        const every = [{ language: published.content.language, published }, ...translations];
        return every.flatMap(({ language, published: text }) => (text === null ? [] : [{ id, number: text.number, language, content: { title: text.content.title, summary: text.content.summary, text: text.content.text, captionsId: text.content.captionsId } }]));
      }),
    );
  }

  idsNamingTopic(productId: string, topicId: string): Promise<readonly string[]> {
    const topic = canonicalUuid(topicId);
    if (topic === undefined) return Promise.resolve([]);
    return Promise.resolve(this.of(productId).filter((row) => [row.draft, row.published?.content].some((content) => content?.topicIds.includes(topic))).map((row) => row.id));
  }

  publishesFile(productId: string, kind: ArticleFileKind, fileId: string): Promise<boolean> {
    return Promise.resolve(namedIn(this.inEveryLanguage(productId).map((row) => row.published?.content), kind, [canonicalUuid(fileId) ?? '']).length > 0);
  }

  filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]> {
    return Promise.resolve(namedIn(this.inEveryLanguage(productId).flatMap((row) => [row.draft, row.published?.content]), kind, fileIds));
  }

  private inEveryLanguage(productId: string): Array<{ readonly draft: TranslationContent | null; readonly published: { readonly content: TranslationContent } | null }> {
    return this.of(productId).flatMap((row) => [row, ...row.translations]);
  }

  private of(productId: string): ArticleSnapshot[] {
    const product = canonicalUuid(productId);
    return this.rows.values().filter((row) => row.productId === product);
  }
}

export class InMemoryArticleVersionRepository implements ArticleVersionRepository {
  private readonly rows = new TenantRows<ArticleVersion>();

  add(version: ArticleVersion): Promise<void> {
    const key = `${version.articleId}/${version.number}`;
    if (this.rows.get(key) !== undefined) throw new Error(`Version ${key} is already kept`);
    this.rows.set(key, version);
    return Promise.resolve();
  }

  listOf(articleId: string): ReturnType<ArticleVersionRepository['listOf']> {
    const id = canonicalUuid(articleId);
    const rows = this.rows.values().filter((row) => row.articleId === id);
    return Promise.resolve(rows.sort((a, b) => b.number - a.number).map((row) => ({ ...row, content: headOf(row.content) })));
  }

  find(articleId: string, number: number): Promise<Option<ArticleVersion>> {
    const row = this.rows.get(`${canonicalUuid(articleId) ?? ''}/${number}`);
    return Promise.resolve(row === undefined ? None : Some(row));
  }

  filesNamed(productId: string, kind: ArticleFileKind, fileIds: readonly string[]): Promise<readonly string[]> {
    const rows = this.rows.values().filter((row) => row.productId === canonicalUuid(productId));
    return Promise.resolve(namedIn(rows.map((row) => row.content), kind, fileIds));
  }
}
