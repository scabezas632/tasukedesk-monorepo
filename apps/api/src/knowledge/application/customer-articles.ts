import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleCaptionsNotFoundError } from '../domain/article-captions.errors.js';
import type { ArticleCaptionsRepository } from '../domain/article-captions.repository.js';
import type { ArticleCaptions } from '../domain/article-captions.js';
import { ArticleImageNotFoundError } from '../domain/article-image.errors.js';
import { suggestArticles } from '../domain/article-suggestions.js';
import { termsOf } from '../domain/article-terms.js';
import { minutesOf, wordsIn } from '../domain/article-length.js';
import { ArticleVideoNotFoundError } from '../domain/article-video.errors.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleHead, ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { Article, ArticleContent, ArticleLanguage } from '../domain/article.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { completionOf } from '../domain/learning-progress.js';
import type { CompletionState } from '../domain/learning-progress.js';
import { readIn } from '../domain/reading-language.js';
import { librariesOf, sectionsOf } from './academy-sections.js';
import { publishedCaptionsOf } from './article-captions.js';
import type { PublishedCaptions } from './article-captions.js';
import type { ReadArticleImage } from './article-images.js';
import type { ArticleTermIndex } from './article-term-index.js';
import { publishedAudiosOf, shownVideosIn } from './article-videos.js';
import type { ShownVideoView, WatchableVideo, WatchArticleVideo } from './article-videos.js';
import { givesCertificate } from './given-certificate.js';
import { offerOfExam } from './offered-exam.js';
import type { OfferedExam } from './offered-exam.js';
import type { ArticleImageContent } from './ports/article-images.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

export interface CustomerArticlesDeps {
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
  readonly customers: KnowledgeCustomerSource;
  readonly topics: KnowledgeTopicDirectory;
  readonly terms: Pick<ArticleTermIndex, 'termsOf'>;
  readonly clock: Clock;
}

export interface CustomerQuery {
  readonly actor: ActorRef;
  /** The caller's text: the alias chosen in the widget of a group (ADR-0116 §9). */
  readonly aliasId?: string | undefined;
}

/** The product whose articles a request is offered while it is being written. None while it has the suggestions off (ADR-0170 §4). */
export async function offeringTo(deps: Pick<CustomerArticlesDeps, 'customers' | 'settings'>, { actor, aliasId }: CustomerQuery): ReturnType<KnowledgeCustomerSource['sourceOf']> {
  const source = await deps.customers.sourceOf(actor, aliasId);
  return source.isSome() && (await deps.settings.of(source.unwrap().productId)).values.suggestsArticles ? source : None;
}

export interface SuggestArticlesQuery extends CustomerQuery {
  /** The caller's text: the topic chosen in the form. */
  readonly topicId?: string | undefined;
  /** What the customer has written so far and has not sent. It goes no further than this use case: never into a store, an event, an error, a log or a trace. */
  readonly text?: string | undefined;
  /** That of the form: what they are offered is told of in it, or else in the original one (ADR-0172 §2). */
  readonly language?: ArticleLanguage | undefined;
}

/** What a customer sees of an article before opening it. */
export type OfferedArticle = Omit<ArticleHead, 'topicIds' | 'video'> & { readonly id: string };
export const offerOf = ({ id, title, summary, language }: SuggestableArticle): OfferedArticle => ({ id, title, summary, language });

/** ADR-0170 §4: at most three articles for the request a customer is writing. It answers nothing, never an error, to whoever gets none. */
export class SuggestArticles {
  constructor(private readonly deps: CustomerArticlesDeps) {}

  async execute(query: SuggestArticlesQuery): Promise<readonly OfferedArticle[]> {
    const source = await offeringTo(this.deps, query);
    if (source.isNone()) return [];
    const { productId, topicId: aliasTopicId } = source.unwrap();
    const topicId = query.topicId === undefined ? aliasTopicId : canonicalUuid(query.topicId);
    const [articles, topics] = await Promise.all([this.deps.articles.listPublished(productId), this.deps.topics.topicsOf(productId)]);
    const terms = termsOf(query.text ?? '');
    const articleTerms = terms.length === 0 ? () => undefined : await this.deps.terms.termsOf(productId, articles);
    return suggestArticles({ articles, topics, topicId, terms, articleTerms, language: query.language, at: this.deps.clock.now() }).map((article) => offerOf(readIn(article, query.language)));
  }
}

/** ADR-0170 §2: the article, while it is published in a product the customer reads. That is all it takes to read it, to see its images and to say it was read. */
export async function readableBy(deps: Pick<CustomerArticlesDeps, 'articles'> & { readonly customers: Pick<KnowledgeCustomerSource, 'reads'> }, actor: ActorRef, articleId: string): Promise<Option<Article>> {
  const found = await deps.articles.findById(articleId);
  return found.isSome() && found.unwrap().isPublished && (await deps.customers.reads(actor, found.unwrap().productId)) ? found : None;
}

export type CustomerArticle = Pick<ArticleContent, 'title' | 'summary' | 'text' | 'language' | 'screen'> & {
  readonly id: string;
  /** Those it is published in, the original first; `language` is the one of what is told here (ADR-0172 §2, §3). */
  readonly languages: readonly ArticleLanguage[];
  /** Which publication it is: what they complete is this one. */
  readonly number: number;
  /** `null` while they did not complete it (ADR-0170 §5). */
  readonly completion: CompletionState | null;
  /** What completes it instead of saying that they read it (§6); `null` when it asks for none. */
  readonly exam: OfferedExam | null;
  /** Whether passing that exam gives a certificate (§7). */
  readonly givesCertificate: boolean;
  /** How long it takes (ADR-0178 §1). */
  readonly minutes: number;
  /** Shown above the text, the same in every language (ADR-0179 §1), with the subtitles there are of it, and the other languages it may be heard in (§6). */
  readonly video: (ShownVideoView & { readonly captions: readonly PublishedCaptions[]; readonly audios: Awaited<ReturnType<typeof publishedAudiosOf>> }) | null;
  /** Where the academy offers it: the first of its sections that has it, as `Academy.sections` says it. `null` when none does. */
  readonly section: { readonly id: string; readonly label: string | null } | null;
};

/** ADR-0170 §2, §3: what is published of an article, also after its review passed. Any other case is the same not found, so nobody learns that somebody is writing one. */
export class GetCustomerArticle {
  constructor(
    private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'topics'> & {
      readonly customers: Pick<KnowledgeCustomerSource, 'reads' | 'academyOf'>;
      readonly progress: Pick<LearningProgressStore, 'of'>;
      readonly exams: Pick<ExamRepository, 'findById'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames'>;
      readonly videos: Pick<ArticleVideoRepository, 'ready'>;
      readonly captions: Pick<ArticleCaptionsRepository, 'heads'>;
    },
  ) {}

  /** `asked`: the language they read in. */
  async execute({ actor, articleId, language: asked }: { readonly actor: ActorRef; readonly articleId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<CustomerArticle, ArticleNotFoundError>> {
    const found = await readableBy(this.deps, actor, articleId);
    const article = found.isSome() ? found.unwrap() : undefined;
    const published = article?.publishedIn(asked) ?? null;
    if (actor.type !== 'CONTACT' || article === undefined || published === null) return Err(new ArticleNotFoundError());
    const [{ id, productId }, { number, content: { title, summary, text, language, video: shown, screen } }] = [article, published];
    const [progress, written, viewOf, captions, audios] = await Promise.all([
      this.deps.progress.of(actor.contactId, [productId]),
      this.deps.exams.findById(id),
      shownVideosIn(this.deps.videos, productId, [shown]),
      publishedCaptionsOf(this.deps.captions, article),
      publishedAudiosOf(this.deps.videos, article),
    ]);
    const [exam, video] = [written.isSome() ? written.unwrap() : undefined, viewOf(shown)];
    return Ok({
      id, title, summary, text, language, number, screen,
      languages: article.publishedLanguages,
      completion: completionOf(article.completable, progress),
      exam: offerOfExam(exam?.offer, progress),
      givesCertificate: await givesCertificate(this.deps.settings, productId, exam?.certifies ?? false),
      minutes: minutesOf(wordsIn(text), video?.duration),
      video: video === null ? null : { ...video, captions, audios },
      section: await this.sectionOf(actor, productId, id),
    });
  }

  private async sectionOf(actor: ActorRef, productId: string, articleId: string): Promise<CustomerArticle['section']> {
    const [academy, libraries] = await Promise.all([this.deps.customers.academyOf(actor), librariesOf(this.deps, [productId])]);
    if (academy.isNone()) return null;
    const section = sectionsOf(libraries, academy.unwrap()).find(({ shelves }) => shelves.some(({ articles }) => articles.some(({ id }) => id === articleId)));
    return section === undefined ? null : { id: section.id, label: section.label };
  }
}

/** ADR-0170 §2: the images of what they read. One of another article of the same product is no secret either: they read that one too. */
export class ReadCustomerArticleImage {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers'> & { readonly images: Pick<ReadArticleImage, 'published'> }) {}

  async execute({ actor, articleId, imageId }: { readonly actor: ActorRef; readonly articleId: string; readonly imageId: string }): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    const article = await readableBy(this.deps, actor, articleId);
    return article.isSome() ? this.deps.images.published(actor.tenantId, article.unwrap().productId, imageId) : Err(new ArticleImageNotFoundError());
  }
}

/** ADR-0170 §1, §2: where they watch the videos of what they read, as with the images. */
export class WatchCustomerArticleVideo {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers'> & { readonly videos: Pick<WatchArticleVideo, 'published'> }) {}

  async execute({ actor, articleId, videoId }: { readonly actor: ActorRef; readonly articleId: string; readonly videoId: string }): Promise<Result<WatchableVideo, ArticleVideoNotFoundError>> {
    const article = await readableBy(this.deps, actor, articleId);
    return article.isSome() ? this.deps.videos.published(actor.tenantId, article.unwrap().productId, videoId) : Err(new ArticleVideoNotFoundError());
  }
}

/** ADR-0179 §5: what the subtitles say, when whoever watches turns them on. Only those the article offers: of the video it shows, in a language it is published in. */
export class ReadCustomerArticleCaptions {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers'> & { readonly captions: Pick<ArticleCaptionsRepository, 'find' | 'heads'> }) {}

  async execute({ actor, articleId, captionsId }: { readonly actor: ActorRef; readonly articleId: string; readonly captionsId: string }): Promise<Result<ArticleCaptions, ArticleCaptionsNotFoundError>> {
    const read = await readableBy(this.deps, actor, articleId);
    if (read.isNone()) return Err(new ArticleCaptionsNotFoundError());
    const article = read.unwrap();
    const offered = (await publishedCaptionsOf(this.deps.captions, article)).some(({ id }) => id === canonicalUuid(captionsId));
    const found = offered ? await this.deps.captions.find(article.productId, captionsId) : undefined;
    return found?.isSome() ? Ok(found.unwrap()) : Err(new ArticleCaptionsNotFoundError());
  }
}
