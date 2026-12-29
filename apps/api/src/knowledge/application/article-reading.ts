import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleReviewState, reviewStateOf } from '../domain/article-review.js';
import type { ReviewDay } from '../domain/article-review.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleListRow, ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { CaptionsHead } from '../domain/article-captions.js';
import type { ArticleCaptionsRepository } from '../domain/article-captions.repository.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { isOutdated } from '../domain/article-translation.js';
import type { ArticleTranslation, PublishedTranslation, TranslationContent } from '../domain/article-translation.js';
import { ArticleStatus } from '../domain/article.js';
import type { ArticleContent, ArticleLanguage, ArticleSnapshot, PublishedArticle, ShownVideo } from '../domain/article.js';
import { byTitle } from '../domain/topic-shelves.js';
import type { ArticleLengths } from './article-lengths.js';
import { audioHeadsOf, shownVideosIn } from './article-videos.js';
import type { ArticleVideoLength, AudioHead, ShownVideoView } from './article-videos.js';
import type { AcademyPages } from './academy-pages.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';
import type { KnowledgeAuthor, KnowledgeAuthorDirectory } from './ports/knowledge-author.directory.js';
import type { KnowledgeTopic, KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface ArticleReadingDeps {
  readonly articles: ArticleRepository;
  readonly versions: ArticleVersionRepository;
  readonly videos: Pick<ArticleVideoRepository, 'ready'>;
  readonly captions: Pick<ArticleCaptionsRepository, 'heads'>;
  readonly topics: KnowledgeTopicDirectory;
  readonly names: KnowledgeAgentNames;
  readonly authors: KnowledgeAuthorDirectory;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
  readonly pages: Pick<AcademyPages, 'of'>;
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly lengths: Pick<ArticleLengths, 'minutesOf'>;
  readonly clock: Clock;
  readonly policy: KnowledgeAccessPolicy;
}

/** Somebody of the team, by name. */
export interface ArticlePerson {
  readonly agentId: string;
  readonly displayName: string;
}

/** ADR-0170 §3: until when the article is taken as valid, as those who write see it. */
export interface ArticleReviewView {
  /** `null`, «Sin responsable»: nobody was named, or who was does not write in the product now. */
  readonly owner: ArticlePerson | null;
  /** Neither is there while the customers do not read it. */
  readonly on: ReviewDay | null;
  readonly state: ArticleReviewState | null;
}

/** A translation of an article in its list. Whoever only reads is told of the published ones, and nothing of what the team has pending. */
export interface ArticleTranslationItem {
  readonly language: ArticleLanguage;
  readonly hasDraft: boolean;
  readonly published: boolean;
  /** «Por actualizar» (ADR-0172 §4). */
  readonly outdated: boolean;
}

export interface ArticleListItem {
  readonly id: string;
  readonly status: ArticleStatus;
  /** Of the draft when the caller writes and there is one, else of what is published. The topics and the language too. */
  readonly title: string;
  readonly topicIds: readonly string[];
  readonly language: ArticleLanguage;
  /** There is something written that the customers do not read. Always `false` for whoever only reads. */
  readonly hasDraft: boolean;
  readonly publishedAt: Date | null;
  /** What the customers read of it now takes, in its original language (ADR-0178 §1); `null` when they read nothing. */
  readonly minutes: number | null;
  readonly updatedAt: Date;
  /** `null` when nobody of the organization is known to have done it. */
  readonly updatedBy: ArticlePerson | null;
  /** `null` for whoever only reads. */
  readonly review: ArticleReviewView | null;
  /** The other languages it is written in (ADR-0172 §1). */
  readonly translations: readonly ArticleTranslationItem[];
}

/** What an article says, with how long its video lasts. `videos`: that one, for who reads it from before an article had one at most (ADR-0179 §10). */
export type ArticleContentView = Omit<ArticleContent, 'video' | 'captionsId' | 'audioId'> & WatchedView & { readonly video: ShownVideoView | null };
export type TranslationContentView = Omit<TranslationContent, 'captionsId' | 'audioId'> & WatchedView;

interface WatchedView {
  readonly videos: readonly ArticleVideoLength[];
  /** Those of this language, and of which video: when it is not the one the article shows, nobody is shown them (ADR-0179 §5). */
  readonly captions: CaptionsHead | null;
  /** The same of its sound, which only a translation has (§6). */
  readonly audio: AudioHead | null;
}

/** The article in another language, as whoever may see it sees it. */
export interface ArticleTranslationView {
  readonly language: ArticleLanguage;
  readonly draft: TranslationContentView | null;
  readonly published: (Omit<PublishedTranslation, 'content' | 'publishedBy'> & { readonly content: TranslationContentView; readonly publishedBy: ArticlePerson | null }) | null;
  readonly outdated: boolean;
}

export type PublishedArticleView = Omit<PublishedArticle, 'content' | 'publishedBy'> & { readonly content: ArticleContentView; readonly publishedBy: ArticlePerson | null };

/** ADR-0170 §1: where the customers find what is published of an article. */
export interface ArticlePlaces {
  /** It is offered in the widget while a request is written. */
  readonly widget: boolean;
  /** The product has an academy. */
  readonly academy: boolean;
  /** The published courses that hold it, by title. */
  readonly courses: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

export interface ArticleView {
  readonly id: string;
  readonly productId: string;
  readonly version: number;
  readonly status: ArticleStatus;
  readonly draft: ArticleContentView | null;
  readonly published: PublishedArticleView | null;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
  /** `null` for whoever only reads. */
  readonly review: ArticleReviewView | null;
  /** `null` for whoever only reads, and while the article is not published. */
  readonly places: ArticlePlaces | null;
  readonly translations: readonly ArticleTranslationView[];
}

export interface ArticleVersionListItem {
  readonly number: number;
  /** The one that was published: each language is published apart, and all are counted together (ADR-0172 §9). */
  readonly language: ArticleLanguage;
  readonly title: string;
  readonly publishedAt: Date;
  readonly publishedBy: ArticlePerson | null;
}

type PersonOf = (agentId: string | null) => ArticlePerson | null;

/** Who these agents are; whoever the organization does not know is nobody. */
export async function peopleOf(names: KnowledgeAgentNames, agentIds: ReadonlyArray<string | null | undefined>): Promise<PersonOf> {
  const wanted = [...new Set(agentIds.filter((id): id is string => typeof id === 'string'))];
  const known = wanted.length === 0 ? new Map<string, string>() : await names.displayNamesOf(wanted);
  return (agentId) => {
    const displayName = agentId === null ? undefined : known.get(agentId);
    return agentId === null || displayName === undefined ? null : { agentId, displayName };
  };
}

type ReviewOf = (article: Pick<ArticleSnapshot, 'ownerId' | 'reviewOn'>) => ArticleReviewView | null;

/** The validity of articles of one product. Who writes in it is asked now: a person who was deactivated or lost the role is in charge of nothing, whatever an article names (ADR-0170 §3). */
async function reviewsIn(deps: { readonly authors: KnowledgeAuthorDirectory; readonly clock: Clock }, productId: string): Promise<ReviewOf> {
  const [authors, now] = [await deps.authors.authorsOf(productId), deps.clock.now()];
  const known = new Map<string, KnowledgeAuthor>(authors.map((author) => [author.agentId, author]));
  return ({ ownerId, reviewOn }) => ({ owner: (ownerId === null ? undefined : known.get(ownerId)) ?? null, on: reviewOn, state: reviewOn === null ? null : reviewStateOf(reviewOn, now) });
}
const noReview: ReviewOf = () => null;

/** What whoever only reads is told of a published article: nothing says that somebody is changing it (ADR-0170 §2). */
const asPublished = <T extends Pick<ArticleSnapshot, 'updatedAt' | 'updatedBy'> & { readonly draft: unknown; readonly published: Pick<PublishedArticle, 'publishedAt' | 'publishedBy'> | null }>(row: T): T =>
  row.published === null ? row : { ...row, draft: null, updatedAt: row.published.publishedAt, updatedBy: row.published.publishedBy };

/** And of its translations. */
const translationsAsPublished = (translations: readonly ArticleTranslation[]): readonly ArticleTranslation[] => translations.filter(({ published }) => published !== null).map((translation) => ({ ...translation, draft: null }));

/** ADR-0170 §9: the articles of a product, the last changed first. Those who write see all of them; whoever only reads, the published ones as the customers read them. */
export class ListArticles {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'articles' | 'names' | 'authors' | 'lengths' | 'clock' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly ArticleListItem[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'READER')) return Err(new ArticleNotAllowedError());
    const all = await this.deps.articles.listByProduct(productId);
    const writes = this.deps.policy.allows(query.actor, productId, 'AUTHOR');
    const rows = writes ? all : all.filter((row) => row.published !== null).map(asPublished).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const read = rows.flatMap(({ id, status, published }) => (published === null || status !== ArticleStatus.PUBLISHED ? [] : [{ id, number: published.number, language: published.content.language, video: published.content.video, translations: [] }]));
    const [personOf, reviewOf, minutesOf] = await Promise.all([peopleOf(this.deps.names, rows.map((row) => row.updatedBy)), writes ? reviewsIn(this.deps, productId) : noReview, this.deps.lengths.minutesOf([productId], read)]);
    const isRead = new Set(read.map(({ id }) => id));
    return Ok(rows.flatMap((row) => itemOf(row, personOf, reviewOf, isRead.has(row.id) ? minutesOf(row) : null, writes)));
  }
}

function itemOf(row: ArticleListRow, personOf: PersonOf, reviewOf: ReviewOf, minutes: number | null, writes: boolean): ArticleListItem[] {
  const head = row.draft ?? row.published?.content;
  if (head === undefined) return []; // an article always has one of the two
  return [
    {
      id: row.id,
      status: row.status,
      title: head.title,
      topicIds: head.topicIds,
      language: head.language,
      hasDraft: row.draft !== null,
      publishedAt: row.published?.publishedAt ?? null,
      minutes,
      updatedAt: row.updatedAt,
      updatedBy: personOf(row.updatedBy),
      review: reviewOf(row),
      translations: row.translations.flatMap((translation) => {
        const published = translation.published !== null;
        return writes || published ? [{ language: translation.language, hasDraft: writes && translation.hasDraft, published, outdated: writes && isOutdated(row, translation) }] : [];
      }),
    },
  ];
}

interface ContentViews {
  readonly original: (content: ArticleContent) => ArticleContentView;
  /** `video`: that of the original, which a translation is read with. */
  readonly translation: (content: TranslationContent, video: ShownVideo | null | undefined) => TranslationContentView;
}

/** How contents of one product are told, with their videos and subtitles read at once. */
async function contentViews(deps: Pick<ArticleReadingDeps, 'videos' | 'captions'>, productId: string, contents: ReadonlyArray<(TranslationContent & Partial<Pick<ArticleContent, 'video'>>) | null | undefined>): Promise<ContentViews> {
  const captionsIds = [...new Set(contents.flatMap((content) => content?.captionsId ?? []))];
  const [shown, heads, audios] = await Promise.all([
    shownVideosIn(deps.videos, productId, contents.map((content) => content?.video)),
    captionsIds.length === 0 ? [] : deps.captions.heads(productId, captionsIds),
    audioHeadsOf(deps.videos, productId, contents.flatMap((content) => content?.audioId ?? [])),
  ]);
  const audioOf = (id: string | null): AudioHead | null => audios.find((audio) => audio.id === id) ?? null;
  const captionsOf = (id: string | null): CaptionsHead | null => heads.find((head) => head.id === id) ?? null;
  const lengthsOf = (video: ShownVideoView | null): readonly ArticleVideoLength[] => (video === null ? [] : [{ id: video.id, duration: video.duration }]);
  return {
    original: ({ captionsId, audioId, ...content }) => {
      const video = shown(content.video);
      return { ...content, video, videos: lengthsOf(video), captions: captionsOf(captionsId), audio: audioOf(audioId) };
    },
    translation: ({ captionsId, audioId, ...content }, video) => ({ ...content, videos: lengthsOf(shown(video)), captions: captionsOf(captionsId), audio: audioOf(audioId) }),
  };
}

/** Only an administrator reads the settings and only an editor the courses: whoever writes is told here what of them is about their article. */
async function placesOf(deps: Pick<ArticleReadingDeps, 'settings' | 'pages' | 'courses' | 'clock'>, { id, productId, reviewOn }: Pick<ArticleSnapshot, 'id' | 'productId' | 'reviewOn'>): Promise<ArticlePlaces> {
  const [settings, page, published] = await Promise.all([deps.settings.of(productId), deps.pages.of(productId), deps.courses.listPublished([productId])]);
  const { suggestsArticles } = settings.values;
  return {
    // The same rule that leaves an article out of the suggestions (§3, §4).
    widget: suggestsArticles && (reviewOn === null || reviewStateOf(reviewOn, deps.clock.now()) !== ArticleReviewState.OVERDUE),
    academy: page !== null,
    courses: published
      .filter((course) => course.articleIds.includes(id))
      .map((course) => ({ id: course.id, title: course.title }))
      .sort(byTitle),
  };
}

export class GetArticle {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'articles' | 'videos' | 'captions' | 'names' | 'authors' | 'settings' | 'pages' | 'courses' | 'clock' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<ArticleView, ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'READER');
    if (loaded.isErr()) return loaded;
    const snapshot = loaded.unwrap().toSnapshot();
    // The version moves with every saved draft: whoever only reads is given the number of the publication, and names no version in any change.
    const writes = this.deps.policy.allows(query.actor, snapshot.productId, 'AUTHOR');
    const { id, productId, version, status, draft, published, updatedAt, updatedBy } = writes ? snapshot : asPublished({ ...snapshot, version: snapshot.published?.number ?? 0 });
    const translations = writes ? snapshot.translations : translationsAsPublished(snapshot.translations);
    const [personOf, reviewOf, viewOf, places] = await Promise.all([
      peopleOf(this.deps.names, [updatedBy, published?.publishedBy, ...translations.map((translation) => translation.published?.publishedBy)]),
      writes ? reviewsIn(this.deps, productId) : noReview,
      contentViews(this.deps, productId, [draft, published?.content, ...translations.flatMap((translation) => [translation.draft, translation.published?.content])]),
      writes && status === ArticleStatus.PUBLISHED ? placesOf(this.deps, snapshot) : null,
    ]);
    return Ok({
      id,
      productId,
      version,
      status,
      draft: draft === null ? null : viewOf.original(draft),
      published: published === null ? null : { ...published, content: viewOf.original(published.content), publishedBy: personOf(published.publishedBy) },
      updatedAt,
      updatedBy: personOf(updatedBy),
      review: reviewOf(snapshot),
      places,
      translations: translations.map((translation) => ({
        language: translation.language,
        draft: translation.draft === null ? null : viewOf.translation(translation.draft, (draft ?? published?.content)?.video),
        published: translation.published === null ? null : { ...translation.published, content: viewOf.translation(translation.published.content, published?.content.video), publishedBy: personOf(translation.published.publishedBy) },
        outdated: writes && isOutdated(snapshot, translation),
      })),
    });
  }
}

/** ADR-0170 §1: every version that was published, the last one first, for those who write. */
export class ListArticleVersions {
  constructor(private readonly deps: ArticleReadingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<readonly ArticleVersionListItem[], ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    const versions = await this.deps.versions.listOf(loaded.unwrap().id);
    const personOf = await peopleOf(this.deps.names, versions.map((version) => version.publishedBy));
    return Ok(versions.map(({ number, content, publishedAt, publishedBy }) => ({ number, language: content.language, title: content.title, publishedAt, publishedBy: personOf(publishedBy) })));
  }
}

export class GetArticleVersion {
  constructor(private readonly deps: ArticleReadingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly articleId: string; readonly number: number }): Promise<Result<PublishedArticleView, ArticleAccessError>> {
    const loaded = await loadArticle(this.deps, query.actor, query.articleId, 'AUTHOR');
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    const found = await this.deps.versions.find(id, query.number);
    if (found.isNone()) return Err(new ArticleNotFoundError());
    const { number, content, publishedAt, publishedBy } = found.unwrap();
    const [personOf, viewOf] = await Promise.all([peopleOf(this.deps.names, [publishedBy]), contentViews(this.deps, productId, [content])]);
    return Ok({ number, content: viewOf.original(content), publishedAt, publishedBy: personOf(publishedBy) });
  }
}

/** ADR-0170 §9: the topics of a product for anybody who opens it in Dojo. Whoever has no role in Desk reads them only here: the configuration of the product stays Desk's. */
export class ListKnowledgeTopics {
  constructor(private readonly deps: Pick<ArticleReadingDeps, 'topics' | 'policy'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly KnowledgeTopic[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'READER')) return Err(new ArticleNotAllowedError());
    return Ok(await this.deps.topics.topicsOf(productId));
  }
}
