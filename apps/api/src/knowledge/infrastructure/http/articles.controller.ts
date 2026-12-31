import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  articleLanguageQuerySchema,
  articleCreatedSchema,
  articleEditorsSchema,
  articleLanguageSchema,
  articleListSchema,
  articleSavedSchema,
  articleSchema,
  articleVersionListSchema,
  changeArticleRequestSchema,
  changeArticleReviewRequestSchema,
  completerListSchema,
  confirmArticleTranslationRequestSchema,
  createArticleRequestSchema,
  listArticlesQuerySchema,
  listCompletersQuerySchema,
  publishArticleRequestSchema,
  publishArticleTranslationRequestSchema,
  publishedArticleSchema,
  saveArticleDraftRequestSchema,
  saveArticleTranslationRequestSchema,
} from '@tasuke/contracts';
import type {
  ArticleLanguageQuery,
  Article,
  ArticleContent as ArticleContentView,
  ArticleCreated,
  ArticleEditors,
  ArticleList,
  ArticleSaved,
  ArticleTranslation,
  ArticleVersionList,
  ChangeArticleRequest,
  ChangeArticleReviewRequest,
  CompleterList,
  ConfirmArticleTranslationRequest,
  CreateArticleRequest,
  ListArticlesQuery,
  ListCompletersQuery,
  PublishArticleRequest,
  PublishArticleTranslationRequest,
  PublishedArticle,
  SaveArticleDraftRequest,
  SaveArticleTranslationRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from '../../application/article-editing.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions } from '../../application/article-reading.js';
import type { ArticleContentView as ArticleContent, ArticleTranslationView, PublishedArticleView } from '../../application/article-reading.js';
import { ChangeArticleReview, RenewArticle } from '../../application/article-review.js';
import { ConfirmArticleTranslation, DiscardArticleTranslation, PublishArticleTranslation, SaveArticleTranslation, WithdrawArticleTranslation } from '../../application/article-translating.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from '../../application/article-writing.js';
import { ListArticleCompleters } from '../../application/course-reading.js';
import { completerList } from './completion.views.js';

/** The id of an article in a path: any text up to a bound; what is not an id is a 404, the same as an id that does not exist. */
const articlePath = z.object({ id: z.string().min(1).max(100) });
type ArticlePath = z.infer<typeof articlePath>;
const versionPath = z.object({ id: z.string().min(1).max(100), number: z.coerce.number().int().min(1).max(1_000_000) });
type VersionPath = z.infer<typeof versionPath>;
const translationPath = articlePath.extend({ language: articleLanguageSchema });
type TranslationPath = z.infer<typeof translationPath>;

/** What the request calls `captions` is the id of some. */
const writtenIn = <T extends { readonly captions?: string | null | undefined }>({ captions, ...content }: T): Omit<T, 'captions'> & { readonly captionsId: string | null | undefined } => ({ ...content, captionsId: captions });
const contentOf = ({ title, summary, text, topicIds, language, video, videos, captions, audio, screen }: ArticleContent): ArticleContentView => ({ title, summary, text, topicIds: [...topicIds], language, video, videos: [...videos], captions, audio, screen });
const publishedOf = ({ number, content, publishedAt, publishedBy }: PublishedArticleView): PublishedArticle => ({ number, content: contentOf(content), publishedAt: publishedAt.toISOString(), publishedBy });
const translationOf = ({ language, draft, published, outdated }: ArticleTranslationView): ArticleTranslation => ({
  language,
  draft: draft === null ? null : { ...draft, videos: [...draft.videos] },
  published: published === null ? null : { number: published.number, content: { ...published.content, videos: [...published.content.videos] }, publishedAt: published.publishedAt.toISOString(), publishedBy: published.publishedBy },
  outdated,
});

/**
 * The articles of the academy over HTTP (ADR-0170 §1, §9): an adapter that turns a request into a command with an identified actor (golden rule 3) and an `Err` into a problem. Agents
 * only: never a customer token nor a product API key. Who may do what is the use cases' (golden rule 9); an article the caller may not see is a 404.
 */
@Controller({ path: 'knowledge/articles', version: '1' })
@UseGuards(AgentAuthGuard)
export class ArticlesController {
  constructor(
    private readonly listArticles: ListArticles,
    private readonly getArticle: GetArticle,
    private readonly listArticleVersions: ListArticleVersions,
    private readonly getArticleVersion: GetArticleVersion,
    private readonly createArticle: CreateArticle,
    private readonly saveArticleDraft: SaveArticleDraft,
    private readonly discardArticleDraft: DiscardArticleDraft,
    private readonly publishArticle: PublishArticle,
    private readonly archiveArticle: ArchiveArticle,
    private readonly restoreArticle: RestoreArticle,
    private readonly renewArticle: RenewArticle,
    private readonly changeArticleReview: ChangeArticleReview,
    private readonly announceArticleEditing: AnnounceArticleEditing,
    private readonly leaveArticleEditing: LeaveArticleEditing,
    private readonly listCompleters: ListArticleCompleters,
    private readonly saveArticleTranslation: SaveArticleTranslation,
    private readonly discardArticleTranslation: DiscardArticleTranslation,
    private readonly publishArticleTranslation: PublishArticleTranslation,
    private readonly confirmArticleTranslation: ConfirmArticleTranslation,
    private readonly withdrawArticleTranslation: WithdrawArticleTranslation,
  ) {}

  /** The articles of a product, the last changed first, without their texts. Whoever writes sees all of them, archived ones included; whoever only reads, the published ones. */
  @Get()
  @ApiOk(articleListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listArticlesQuerySchema }) query: ListArticlesQuery, @CurrentActor() actor: AgentActorRef): Promise<ArticleList> {
    const items = orProblem(await this.listArticles.execute({ actor, productId: query.productId }));
    return { items: items.map((item) => ({ ...item, topicIds: [...item.topicIds], translations: [...item.translations], publishedAt: item.publishedAt?.toISOString() ?? null, updatedAt: item.updatedAt.toISOString() })) };
  }

  /** A new draft, by an author of the product or above. It needs a title only. 422 `INVALID_ARTICLE` names the field; 409 `ARTICLE_LIMIT_REACHED`. */
  @Post()
  @ApiOk(articleCreatedSchema, { status: 201, description: 'The draft was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createArticleRequestSchema }) body: CreateArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleCreated> {
    const { productId, ...content } = body;
    const { articleId, version } = orProblem(await this.createArticle.execute({ actor, productId, content: writtenIn(content) }));
    return { id: articleId, version };
  }

  /** The article with its text. Whoever only reads gets it while it is published, and never learns that it has changes pending. */
  @Get(':id')
  @ApiOk(articleSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: articlePath }) path: ArticlePath, @CurrentActor() actor: AgentActorRef): Promise<Article> {
    const { draft, published, updatedAt, places, translations, ...article } = orProblem(await this.getArticle.execute({ actor, articleId: path.id }));
    return { ...article, places: places === null ? null : { ...places, courses: [...places.courses] }, draft: draft === null ? null : contentOf(draft), published: published === null ? null : publishedOf(published), updatedAt: updatedAt.toISOString(), translations: translations.map(translationOf) };
  }

  /** Replaces the draft; the customers go on reading what is published. 409 `CONCURRENT_MODIFICATION` when somebody changed the article since `expectedVersion`. */
  @Put(':id/draft')
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async saveDraft(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: saveArticleDraftRequestSchema }) body: SaveArticleDraftRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    const { expectedVersion, ...content } = body;
    return orProblem(await this.saveArticleDraft.execute({ actor, articleId: path.id, expectedVersion, content: writtenIn(content) }));
  }

  /** Throws away the changes of a published article. 409 `ARTICLE_WITHOUT_CHANGES` without any, or when it is not published. */
  @Post(':id/discard-draft')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async discardDraft(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.discardArticleDraft.execute({ actor, articleId: path.id, expectedVersion: body.expectedVersion }));
  }

  /**
   * Shows the draft to the customers, by an editor or above, and keeps it as a version. Whoever had completed the article keeps it completed; with `changeMatters` they are told that it
   * changed since. 422 `INVALID_ARTICLE` names what is missing: a summary, a text or a topic.
   */
  @Post(':id/publish')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publish(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: publishArticleRequestSchema }) body: PublishArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.publishArticle.execute({ actor, articleId: path.id, ...body }));
  }

  /** Takes the article away from the customers and keeps it, by an editor or above. */
  @Post(':id/archive')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.archiveArticle.execute({ actor, articleId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Brings an archived article back as a draft, by an editor or above: nothing goes back to the customers without being published. */
  @Post(':id/restore')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.restoreArticle.execute({ actor, articleId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** ADR-0170 §3: what the customers read is still valid, for six months more, and no version is published. By the person in charge or an editor. 409 `ARTICLE_NOT_PUBLISHED`. */
  @Post(':id/renew')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async renew(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.renewArticle.execute({ actor, articleId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** ADR-0170 §3: the person in charge and the day of the review, from tomorrow to two years ahead, by an editor or above. 422 `INVALID_ARTICLE` names `ownerId` or `reviewOn`. */
  @Put(':id/review')
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeReview(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: changeArticleReviewRequestSchema }) body: ChangeArticleReviewRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.changeArticleReview.execute({ actor, articleId: path.id, ...body }));
  }

  /**
   * ADR-0172 §4: the article in another language, by an author or above; the first time, it begins it. The customers go on reading what is published. 422 `INVALID_ARTICLE` names the field, or
   * `language` when it is the original one. 409 `CONCURRENT_MODIFICATION` when somebody changed that language since `expectedVersion`, not when they changed the original.
   */
  @Put(':id/translations/:language/draft')
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async saveTranslation(@Param({ schema: translationPath }) path: TranslationPath, @Body({ schema: saveArticleTranslationRequestSchema }) body: SaveArticleTranslationRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    const { expectedVersion, audio, ...content } = body;
    return orProblem(await this.saveArticleTranslation.execute({ actor, articleId: path.id, language: path.language, expectedVersion, content: { ...writtenIn(content), audioId: audio } }));
  }

  /** Throws away the changes of a translation, and the whole of one that was never published. 409 `ARTICLE_WITHOUT_CHANGES` without any. */
  @Post(':id/translations/:language/discard-draft')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async discardTranslation(@Param({ schema: translationPath }) path: TranslationPath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.discardArticleTranslation.execute({ actor, articleId: path.id, language: path.language, expectedVersion: body.expectedVersion }));
  }

  /**
   * Shows the draft of a translation to the customers who read in that language, by an editor or above, and keeps it as a version. It does not renew the review of the article. 409
   * `ARTICLE_NOT_PUBLISHED` while the original is not published; 422 `INVALID_ARTICLE` names what is missing.
   */
  @Post(':id/translations/:language/publish')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publishTranslation(@Param({ schema: translationPath }) path: TranslationPath, @Body({ schema: publishArticleTranslationRequestSchema }) body: PublishArticleTranslationRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.publishArticleTranslation.execute({ actor, articleId: path.id, language: path.language, ...body }));
  }

  /** What changed in the original leaves the translation as it is, says an editor or above: it is no longer `outdated`, and nothing is published. 409 `ARTICLE_NOT_PUBLISHED`. */
  @Post(':id/translations/:language/confirm')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async confirmTranslation(@Param({ schema: translationPath }) path: TranslationPath, @Body({ schema: confirmArticleTranslationRequestSchema }) body: ConfirmArticleTranslationRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.confirmArticleTranslation.execute({ actor, articleId: path.id, language: path.language, ...body }));
  }

  /** Takes a translation away from the customers, who read the original again, and keeps it as a draft, by an editor or above. 409 `ARTICLE_NOT_PUBLISHED`. */
  @Post(':id/translations/:language/withdraw')
  @HttpCode(200)
  @ApiOk(articleSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async withdrawTranslation(@Param({ schema: translationPath }) path: TranslationPath, @Body({ schema: changeArticleRequestSchema }) body: ChangeArticleRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleSaved> {
    return orProblem(await this.withdrawArticleTranslation.execute({ actor, articleId: path.id, language: path.language, expectedVersion: body.expectedVersion }));
  }

  /** What was published, the last one first, for whoever writes in the product. */
  @Get(':id/versions')
  @ApiOk(articleVersionListSchema)
  @ApiProblems(401, 403, 404, 500)
  async versions(@Param({ schema: articlePath }) path: ArticlePath, @CurrentActor() actor: AgentActorRef): Promise<ArticleVersionList> {
    const items = orProblem(await this.listArticleVersions.execute({ actor, articleId: path.id }));
    return { items: items.map((item) => ({ ...item, publishedAt: item.publishedAt.toISOString() })) };
  }

  /** One published version with its text. */
  @Get(':id/versions/:number')
  @ApiOk(publishedArticleSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async version(@Param({ schema: versionPath }) path: VersionPath, @CurrentActor() actor: AgentActorRef): Promise<PublishedArticle> {
    return publishedOf(orProblem(await this.getArticleVersion.execute({ actor, articleId: path.id, number: path.number })));
  }

  /** ADR-0170 §9: who completed the article, the last one first, by name and company; never their e-mail. For the editors of its product. */
  @Get(':id/completions')
  @ApiOk(completerListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async completions(@Param({ schema: articlePath }) path: ArticlePath, @Query({ schema: listCompletersQuerySchema }) page: ListCompletersQuery, @CurrentActor() actor: AgentActorRef): Promise<CompleterList> {
    return completerList(orProblem(await this.listCompleters.execute({ actor, articleId: path.id, ...page })));
  }

  /** The caller has the article open to edit it in a language, for a minute since the last time they said so, and learns who else does in the same one. It blocks nobody. */
  @Put(':id/editing')
  @ApiOk(articleEditorsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async announceEditing(@Param({ schema: articlePath }) path: ArticlePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentActor() actor: AgentActorRef): Promise<ArticleEditors> {
    return { others: [...orProblem(await this.announceArticleEditing.execute({ actor, articleId: path.id, language }))] };
  }

  @Delete(':id/editing')
  @ApiNoContent({ description: 'The caller is no longer editing the article' })
  @ApiProblems(401, 403, 404, 500)
  async leaveEditing(@Param({ schema: articlePath }) path: ArticlePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.leaveArticleEditing.execute({ actor, articleId: path.id }));
  }
}
