import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleCaptionsNotFoundError } from '../domain/article-captions.errors.js';
import type { InvalidArticleCaptionsError } from '../domain/article-captions.errors.js';
import type { ArticleCaptionsRepository } from '../domain/article-captions.repository.js';
import { newArticleCaptions } from '../domain/article-captions.js';
import type { ArticleCaptions, CaptionCue, CaptionsHead } from '../domain/article-captions.js';
import { ArticleVideoNotFoundError } from '../domain/article-video.errors.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { Article, ArticleLanguage } from '../domain/article.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { sweepUnusedFilesTaskOf } from './sweep-unused-article-files.js';

export interface AddArticleCaptionsCommand {
  readonly actor: ActorRef;
  /** The caller's text, both: they arrive in a path. */
  readonly productId: string;
  readonly videoId: string;
  readonly cues: readonly CaptionCue[];
}

/**
 * ADR-0179 §5: subtitles for a video, uploaded or corrected by whoever writes in the product. Like an image, they are kept before any article names them: the draft that is saved after is what
 * says that they are its subtitles in a language, and the sweep deletes the ones nobody named.
 */
export class AddArticleCaptions {
  constructor(
    private readonly deps: {
      readonly captions: Pick<ArticleCaptionsRepository, 'add'>;
      readonly videos: Pick<ArticleVideoRepository, 'find'>;
      readonly policy: KnowledgeAccessPolicy;
      readonly scheduler: Scheduler;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute(command: AddArticleCaptionsCommand): Promise<Result<CaptionsHead, ArticleNotAllowedError | ArticleVideoNotFoundError | InvalidArticleCaptionsError>> {
    const { captions, videos, policy, scheduler, unitOfWork, contexts } = this.deps;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    const video = await videos.find(productId, command.videoId);
    if (video.isNone() || video.unwrap().readyAt === null) return Err(new ArticleVideoNotFoundError());
    const ctx = contexts.create({ actor: command.actor });
    const made = newArticleCaptions(video.unwrap(), command.cues, ctx);
    if (made.isErr()) return made;
    const added = made.unwrap();
    return unitOfWork.run(async () => {
      await captions.add(added);
      await scheduler.schedule(sweepUnusedFilesTaskOf('captions', ctx.now));
      return Ok({ id: added.id, videoId: added.videoId, lines: added.cues.length });
    });
  }
}

/** ADR-0179 §5: what some subtitles say, for who watches the video with them, as with the video. Whoever writes in the product, any of it; whoever only reads, those an article shows its readers now. */
export class ReadArticleCaptions {
  constructor(
    private readonly deps: { readonly captions: Pick<ArticleCaptionsRepository, 'find'>; readonly articles: Pick<ArticleRepository, 'publishesFile'>; readonly policy: KnowledgeAccessPolicy },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly videoId: string; readonly captionsId: string }): Promise<Result<ArticleCaptions, ArticleCaptionsNotFoundError>> {
    const { captions, articles, policy } = this.deps;
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const reads = policy.allows(query.actor, productId, 'AUTHOR') || (policy.allows(query.actor, productId, 'READER') && (await articles.publishesFile(productId, 'captions', query.captionsId)));
    const found = reads ? await captions.find(productId, query.captionsId) : undefined;
    return found?.isSome() && found.unwrap().videoId === canonicalUuid(query.videoId) ? Ok(found.unwrap()) : Err(new ArticleCaptionsNotFoundError());
  }
}

/** The subtitles of an article in one of the languages it is published in. */
export interface PublishedCaptions {
  readonly language: ArticleLanguage;
  readonly id: string;
}

/** ADR-0179 §6: the subtitles whoever watches the video of an article may turn on, in every language it is published with them. Those of a video it had before are none: they no longer match. */
export async function publishedCaptionsOf(captions: Pick<ArticleCaptionsRepository, 'heads'>, article: Article): Promise<readonly PublishedCaptions[]> {
  const videoId = article.published?.content.video?.id;
  const named = article.publishedLanguages.flatMap((language): PublishedCaptions[] => {
    const id = article.publishedIn(language)?.content.captionsId ?? null;
    return id === null ? [] : [{ language, id }];
  });
  if (videoId === undefined || named.length === 0) return [];
  const heads = await captions.heads(article.productId, named.map(({ id }) => id));
  const ofVideo = new Set(heads.filter((head) => head.videoId === videoId).map(({ id }) => id));
  return named.filter(({ id }) => ofVideo.has(id));
}
