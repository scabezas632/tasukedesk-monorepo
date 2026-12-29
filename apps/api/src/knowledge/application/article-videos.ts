import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleVideoIncompleteError, ArticleVideoNotFoundError, ArticleVideosNotConfiguredError } from '../domain/article-video.errors.js';
import type { InvalidArticleVideoError } from '../domain/article-video.errors.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { newArticleVideo } from '../domain/article-video.js';
import type { ArticleVideo, ArticleVideoQuality, ArticleVideoVersion } from '../domain/article-video.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { Article, ArticleLanguage, ShownVideo } from '../domain/article.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleVideoStore, TemporaryAddress } from './ports/article-videos.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import { sweepUnusedFilesTaskOf } from './sweep-unused-article-files.js';

export interface ArticleVideoDeps {
  readonly videos: ArticleVideoRepository;
  /** `None` while the installation keeps no videos (ADR-0170 §1). */
  readonly store: Option<ArticleVideoStore>;
  readonly policy: KnowledgeAccessPolicy;
}

export interface StartArticleVideoDeps extends ArticleVideoDeps {
  readonly scheduler: Scheduler;
  readonly products: KnowledgeProductDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface StartArticleVideoCommand extends Pick<ArticleVideo, 'duration' | 'versions'> {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The video it is the sound of another language for (ADR-0179 §6). */
  readonly pictureOf?: string | undefined;
}

/**
 * ADR-0170 §1: a video of a product, by whoever writes in it, announced by the browser that converted it. Its versions are sent after, straight to the store. As with an image, the row is
 * there before the bytes: whatever stops in between leaves a row nobody names, which the sweep deletes with what had arrived.
 */
export class StartArticleVideo {
  constructor(private readonly deps: StartArticleVideoDeps) {}

  async execute(command: StartArticleVideoCommand): Promise<Result<Pick<ArticleVideo, 'id'>, ArticleNotAllowedError | ArticleVideosNotConfiguredError | ArticleVideoNotFoundError | InvalidArticleVideoError | InvalidArticleError>> {
    const { videos, store, policy, scheduler, products, unitOfWork, contexts } = this.deps;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    if (store.isNone()) return Err(new ArticleVideosNotConfiguredError());
    const ctx = contexts.create({ actor: command.actor });
    const picture = command.pictureOf === undefined ? undefined : (await videos.ready(productId, [command.pictureOf]))[0];
    if (command.pictureOf !== undefined && (picture === undefined || picture.pictureOf !== null)) return Err(new ArticleVideoNotFoundError());
    const announced = newArticleVideo({ productId, duration: command.duration, versions: command.versions }, ctx, picture);
    if (announced.isErr()) return announced;
    if ((await products.findMany([productId])).length === 0) return Err(new InvalidArticleError('productId', 'INVALID'));
    const video = announced.unwrap();
    return unitOfWork.run(async () => {
      await videos.add(video);
      await scheduler.schedule(sweepUnusedFilesTaskOf('video', ctx.now));
      return Ok({ id: video.id });
    });
  }
}

export interface ArticleVideoCommand {
  readonly actor: ActorRef;
  /** The caller's text, both: they arrive in a path. */
  readonly productId: string;
  readonly videoId: string;
}

type SendingError = ArticleNotAllowedError | ArticleVideosNotConfiguredError | ArticleVideoNotFoundError;

/** The video somebody who writes in the product is sending, and the store it goes to. */
async function beingSent({ videos, store, policy }: ArticleVideoDeps, command: ArticleVideoCommand): Promise<Result<{ readonly video: ArticleVideo; readonly store: ArticleVideoStore }, SendingError>> {
  const productId = canonicalUuid(command.productId) ?? command.productId;
  if (!policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
  if (store.isNone()) return Err(new ArticleVideosNotConfiguredError());
  const found = await videos.find(productId, command.videoId);
  return found.isNone() ? Err(new ArticleVideoNotFoundError()) : Ok({ video: found.unwrap(), store: store.unwrap() });
}

/** ADR-0170 §1: where to send one version of a video, asked for right before sending it. There is none once the video is ready: what an article shows is never sent again. */
export class AddressArticleVideoUpload {
  constructor(private readonly deps: ArticleVideoDeps) {}

  async execute(command: ArticleVideoCommand & { readonly quality: ArticleVideoQuality }): Promise<Result<TemporaryAddress, SendingError>> {
    const sending = await beingSent(this.deps, command);
    if (sending.isErr()) return sending;
    const { video, store } = sending.unwrap();
    const version = video.versions.find(({ quality }) => quality === command.quality);
    if (version === undefined || video.readyAt !== null) return Err(new ArticleVideoNotFoundError());
    return Ok(await store.uploadAddress({ tenantId: command.actor.tenantId, videoId: video.id, quality: version.quality }, version.size));
  }
}

/** ADR-0170 §1: every version was sent. The video is ready, and an article may name it, once the store has each of them as it was announced. Said again, it is the same. */
export class CompleteArticleVideo {
  constructor(private readonly deps: ArticleVideoDeps & { readonly clock: Clock }) {}

  async execute(command: ArticleVideoCommand): Promise<Result<void, SendingError | ArticleVideoIncompleteError>> {
    const sending = await beingSent(this.deps, command);
    if (sending.isErr()) return sending;
    const { video, store } = sending.unwrap();
    if (video.readyAt !== null) return Ok(undefined);
    const arrived = await Promise.all(video.versions.map(({ quality, size }) => store.arrived({ tenantId: command.actor.tenantId, videoId: video.id, quality }, size)));
    if (arrived.includes(false)) return Err(new ArticleVideoIncompleteError());
    return (await this.deps.videos.markReady(video.id, this.deps.clock.now())) ? Ok(undefined) : Err(new ArticleVideoNotFoundError());
  }
}

/** A video with where to watch each of its versions. */
export interface WatchableVideo extends Pick<ArticleVideo, 'id' | 'duration'> {
  readonly versions: ReadonlyArray<ArticleVideoVersion & { readonly address: TemporaryAddress }>;
}

/**
 * ADR-0170 §1, §2: where to watch a video, for who sees it, as with the images. Whoever writes in the product, any video of it that is ready; whoever only reads, one that an article shows
 * its readers now. Every other case is one and the same answer, that there is no such video.
 */
export class WatchArticleVideo {
  constructor(private readonly deps: ArticleVideoDeps & { readonly articles: Pick<ArticleRepository, 'publishesFile'> }) {}

  async execute(query: ArticleVideoCommand): Promise<Result<WatchableVideo, ArticleVideoNotFoundError>> {
    const { actor, videoId } = query;
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (this.deps.policy.allows(actor, productId, 'AUTHOR')) return this.watch(actor.tenantId, productId, videoId);
    if (this.deps.policy.allows(actor, productId, 'READER')) return this.published(actor.tenantId, productId, videoId);
    return Err(new ArticleVideoNotFoundError());
  }

  /** The video, if an article of the product that is published now shows it. It asks nothing about who watches: the caller has checked that they read what the product publishes. */
  async published(tenantId: TenantId, productId: string, videoId: string): Promise<Result<WatchableVideo, ArticleVideoNotFoundError>> {
    return (await this.deps.articles.publishesFile(productId, 'video', videoId)) ? this.watch(tenantId, productId, videoId) : Err(new ArticleVideoNotFoundError());
  }

  private async watch(tenantId: TenantId, productId: string, videoId: string): Promise<Result<WatchableVideo, ArticleVideoNotFoundError>> {
    const found = await this.deps.videos.find(productId, videoId);
    if (this.deps.store.isNone() || found.isNone()) return Err(new ArticleVideoNotFoundError());
    const [store, { id, duration, versions, readyAt }] = [this.deps.store.unwrap(), found.unwrap()];
    if (readyAt === null) return Err(new ArticleVideoNotFoundError());
    return Ok({ id, duration, versions: await Promise.all(versions.map(async (version) => ({ ...version, address: await store.watchAddress({ tenantId, videoId: id, quality: version.quality }) }))) });
  }
}

/** What is said of a video before anybody asks to watch it. */
export type ArticleVideoLength = Pick<ArticleVideo, 'id' | 'duration'>;

/** The video of an article, with how long it lasts. */
export type ShownVideoView = ShownVideo & ArticleVideoLength;

/** The videos some articles of a product show, with how long each lasts. One that is gone is none. */
export async function shownVideosIn(videos: Pick<ArticleVideoRepository, 'ready'>, productId: string, shown: ReadonlyArray<ShownVideo | null | undefined>): Promise<(video: ShownVideo | null | undefined) => ShownVideoView | null> {
  const ids = [...new Set(shown.flatMap((video) => video?.id ?? []))];
  const durations = new Map((ids.length === 0 ? [] : await videos.ready(productId, ids)).map(({ id, duration }) => [id, duration]));
  return (video) => {
    const duration = video === null || video === undefined ? undefined : durations.get(video.id);
    return video === null || video === undefined || duration === undefined ? null : { id: video.id, coverId: video.coverId, duration };
  };
}

/** A video heard in another language, before anybody asks to watch it: whose picture it has. */
export interface AudioHead {
  readonly id: string;
  readonly videoId: string;
}

/** Of these videos of a product, those that are another one heard in another language (ADR-0179 §6). */
export async function audioHeadsOf(videos: Pick<ArticleVideoRepository, 'ready'>, productId: string, ids: readonly string[]): Promise<readonly AudioHead[]> {
  const asked = [...new Set(ids)];
  const found = asked.length === 0 ? [] : await videos.ready(productId, asked);
  return found.flatMap(({ id, pictureOf }) => (pictureOf === null ? [] : [{ id, videoId: pictureOf }]));
}

/** ADR-0179 §6: the languages the video of an article may be heard in, besides its own. As with its subtitles, those of a video it had before are none. */
export async function publishedAudiosOf(videos: Pick<ArticleVideoRepository, 'ready'>, article: Article): Promise<ReadonlyArray<{ readonly language: ArticleLanguage; readonly id: string }>> {
  const videoId = article.published?.content.video?.id;
  const named = article.publishedLanguages.flatMap((language) => {
    const id = article.publishedIn(language)?.content.audioId ?? null;
    return id === null ? [] : [{ language, id }];
  });
  if (videoId === undefined) return [];
  const heads = await audioHeadsOf(videos, article.productId, named.map(({ id }) => id));
  return named.filter(({ id }) => heads.some((head) => head.id === id && head.videoId === videoId));
}
