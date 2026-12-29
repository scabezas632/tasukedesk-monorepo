import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CaptionGeneratorNotConfiguredError } from '../domain/article-captions.errors.js';
import type { ArticleCaptionsRepository } from '../domain/article-captions.repository.js';
import { newArticleCaptions } from '../domain/article-captions.js';
import type { CaptionCue, CaptionsHead } from '../domain/article-captions.js';
import { ArticleVideoNotFoundError } from '../domain/article-video.errors.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import type { ArticleVideo } from '../domain/article-video.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CaptionGenerationRepository } from '../domain/caption-generation.repository.js';
import { CAPTION_GENERATION_LIMIT_MS, generationStateAt, newCaptionGeneration } from '../domain/caption-generation.js';
import type { CaptionGeneration, CaptionGenerationFailure, CaptionGenerationState } from '../domain/caption-generation.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { CaptionGeneratorRefusedError } from './ports/caption-generator.js';
import type { CaptionGenerator } from './ports/caption-generator.js';
import { sweepUnusedFilesTaskOf } from './sweep-unused-article-files.js';

/** The scheduler task that has the subtitles of a video written. It runs again and again until they are. */
export const WRITE_CAPTIONS_TASK = 'knowledge.write-captions';
export const WRITE_CAPTIONS_ATTEMPTS = 5;
/** How long between one look at the service and the next. */
const LOOK_AGAIN_MS = 10_000;
/** The same once nobody waits for it, only to delete what it has, and how long after they were asked for it is left at that. */
const DELETE_AGAIN_MS = 10 * 60_000;
const DELETE_LIMIT_MS = 24 * 60 * 60_000;

/** How the subtitles of a video are going. `captions`: the draft that waits, once `READY`. `reason`: why there is none, once `FAILED`. */
export interface CaptionGenerationView {
  readonly status: CaptionGenerationState['status'];
  readonly language: ArticleLanguage;
  readonly captions: CaptionsHead | null;
  readonly reason: CaptionGenerationFailure | null;
}

export interface CaptionGenerationCommand {
  readonly actor: ActorRef;
  /** The caller's text, both: they arrive in a path. */
  readonly productId: string;
  readonly videoId: string;
}

const beingWritten = ({ language }: CaptionGeneration): CaptionGenerationView => ({ status: 'WRITING', language, captions: null, reason: null });

/**
 * ADR-0179 §7: somebody who writes in the product asks for the subtitles of ONE video, in the language that is spoken in it. Never by itself. While they are being written, asking again is the
 * same; anything else the video had waiting gives way.
 */
export class GenerateArticleCaptions {
  constructor(
    private readonly deps: {
      readonly generations: CaptionGenerationRepository;
      readonly videos: Pick<ArticleVideoRepository, 'find'>;
      /** `None` while nobody connected a service. */
      readonly generator: Option<CaptionGenerator>;
      readonly policy: KnowledgeAccessPolicy;
      readonly scheduler: Scheduler;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
      readonly clock: Clock;
    },
  ) {}

  async execute(command: CaptionGenerationCommand & { readonly language: ArticleLanguage }): Promise<Result<CaptionGenerationView, ArticleNotAllowedError | CaptionGeneratorNotConfiguredError | ArticleVideoNotFoundError>> {
    const { generations, videos, generator, policy, scheduler, unitOfWork, contexts, clock } = this.deps;
    const { actor, language } = command;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!policy.allows(actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    if (generator.isNone()) return Err(new CaptionGeneratorNotConfiguredError());
    const video = await videos.find(productId, command.videoId);
    if (video.isNone() || video.unwrap().readyAt === null) return Err(new ArticleVideoNotFoundError());
    return unitOfWork.run(async () => {
      const before = await generations.find(productId, video.unwrap().id);
      if (before.isSome() && before.unwrap().language === language && generationStateAt(before.unwrap(), clock.now()).status === 'WRITING') return Ok(beingWritten(before.unwrap()));
      const generation = newCaptionGeneration(video.unwrap(), language, contexts.create({ actor }));
      if (!(await generations.put(generation))) return Err(new ArticleVideoNotFoundError());
      const { id: generationId, videoId, requestedAt } = generation;
      await scheduler.schedule({ type: WRITE_CAPTIONS_TASK, payload: { productId, videoId, generationId, since: requestedAt.toISOString() }, runAt: requestedAt, dedupeKey: `${WRITE_CAPTIONS_TASK}:${generationId}` });
      return Ok(beingWritten(generation));
    });
  }
}

/** How the subtitles somebody asked for are going, for whoever writes in the product. `null` when there are none on their way nor waiting: a draft nobody reviewed for a week is deleted, as any subtitles. */
export class ReadCaptionGeneration {
  constructor(
    private readonly deps: { readonly generations: Pick<CaptionGenerationRepository, 'find'>; readonly captions: Pick<ArticleCaptionsRepository, 'heads'>; readonly policy: KnowledgeAccessPolicy; readonly clock: Clock },
  ) {}

  async execute(query: CaptionGenerationCommand): Promise<Result<CaptionGenerationView | null, ArticleNotAllowedError>> {
    const { generations, captions, policy, clock } = this.deps;
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!policy.allows(query.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    const found = await generations.find(productId, query.videoId);
    if (found.isNone()) return Ok(null);
    const state = generationStateAt(found.unwrap(), clock.now());
    if (state.status === 'WRITING') return Ok(beingWritten(found.unwrap()));
    const { language } = found.unwrap();
    if (state.status === 'FAILED') return Ok({ status: 'FAILED', language, captions: null, reason: state.reason });
    const [head] = await captions.heads(productId, [state.captionsId]);
    return Ok(head === undefined ? null : { status: 'READY', language, captions: head, reason: null });
  }
}

/** Whoever writes in the product cancels the subtitles that are being written, or discards those that wait. Said again, it is the same. The task sees to what the service has. */
export class DiscardCaptionGeneration {
  constructor(private readonly deps: { readonly generations: Pick<CaptionGenerationRepository, 'remove'>; readonly policy: KnowledgeAccessPolicy }) {}

  async execute(command: CaptionGenerationCommand): Promise<Result<void, ArticleNotAllowedError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(command.actor, productId, 'AUTHOR')) return Err(new ArticleNotAllowedError());
    await this.deps.generations.remove(productId, command.videoId);
    return Ok(undefined);
  }
}

export interface WriteCaptionsRun {
  readonly tenantId: TenantId;
  readonly productId: string;
  readonly videoId: string;
  readonly generationId: string;
  /** When they were asked for. */
  readonly since: Date;
  /** The number of this try, from 1. */
  readonly attempt: number;
}

/**
 * ADR-0179 §7: has a service write the subtitles, one look at a time: it gives it the video, waits for it and leaves what it wrote as a draft beside the video. However they end, what the
 * service has of them is deleted, also when they were cancelled, replaced or given up: it does not delete what it is still writing, so the task comes back for it. Nothing of what is said in
 * the video goes to the log.
 */
export class WriteGeneratedCaptions {
  constructor(
    private readonly deps: {
      readonly generations: Pick<CaptionGenerationRepository, 'find' | 'end'>;
      readonly videos: Pick<ArticleVideoRepository, 'find'>;
      readonly captions: Pick<ArticleCaptionsRepository, 'add'>;
      readonly generator: Option<CaptionGenerator>;
      readonly scheduler: Scheduler;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
      readonly clock: Clock;
      readonly logger: AppLogger;
    },
  ) {}

  async execute(run: WriteCaptionsRun): Promise<TaskOutcome> {
    if (this.deps.generator.isNone()) return this.failed(run, 'NOT_CONFIGURED');
    try {
      return await this.look(run, this.deps.generator.unwrap());
    } catch (error) {
      const refused = error instanceof CaptionGeneratorRefusedError;
      if (!refused && run.attempt < WRITE_CAPTIONS_ATTEMPTS) throw error;
      const code = refused ? error.code : error instanceof Error ? error.name : 'UNKNOWN';
      await this.failed(run, code);
      return this.deleteLater(run, code);
    }
  }

  private async look(run: WriteCaptionsRun, service: CaptionGenerator): Promise<TaskOutcome> {
    const { generations, videos, clock } = this.deps;
    const { tenantId, productId, generationId: id, since } = run;
    const now = clock.now();
    const found = await generations.find(productId, run.videoId);
    const video = await videos.find(productId, run.videoId);
    const wanted = found.isSome() && found.unwrap().id === id && found.unwrap().state.status === 'WRITING' && video.isSome() ? { ...found.unwrap(), video: video.unwrap() } : undefined;
    if (wanted === undefined) return this.delete(run, service);
    const work = await service.read(id);
    if (work.status === 'UNKNOWN' || work.status === 'WRITING') {
      if (now.getTime() - since.getTime() < CAPTION_GENERATION_LIMIT_MS) {
        if (work.status === 'UNKNOWN') await service.start({ id, file: { tenantId, videoId: wanted.videoId, quality: lightest(wanted.video) }, language: wanted.language });
        return TaskOutcome.rescheduled(new Date(now.getTime() + LOOK_AGAIN_MS));
      }
      await this.failed(run, 'TOO_LONG');
    } else if (work.status === 'FAILED') await this.failed(run, 'SERVICE_FAILED');
    else await this.keep(run, wanted.video, work.cues);
    return this.delete(run, service);
  }

  private async delete(run: WriteCaptionsRun, service: CaptionGenerator): Promise<TaskOutcome> {
    return (await service.forget(run.generationId)) ? TaskOutcome.completed() : this.deleteLater(run, 'STILL_WRITING');
  }

  /** `code`: why it could not be now. Whoever installed is told when it never could. */
  private deleteLater({ since, productId, videoId }: WriteCaptionsRun, code: string): TaskOutcome {
    const now = this.deps.clock.now().getTime();
    if (now - since.getTime() < DELETE_LIMIT_MS) return TaskOutcome.rescheduled(new Date(now + DELETE_AGAIN_MS));
    this.deps.logger.warn('article_captions_not_deleted', { productId, videoId, code });
    return TaskOutcome.completed();
  }

  /** What the service wrote, as a draft. One heard in another language is written for the video whose picture it has, which is the one of the article. */
  private async keep(run: WriteCaptionsRun, video: ArticleVideo, cues: readonly CaptionCue[]): Promise<void> {
    const { generations, captions, scheduler, unitOfWork, contexts } = this.deps;
    const work = { ...run, id: run.generationId };
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: run.tenantId, reason: 'caption-generator' } });
    const said = cues.filter(({ start }) => start < video.duration * 1000);
    const made = newArticleCaptions({ ...video, id: video.pictureOf ?? video.id }, said, ctx);
    if (made.isErr()) {
      const { reason } = made.unwrapErr();
      if (reason === 'REQUIRED') await generations.end(work, { status: 'FAILED', reason: 'NO_SPEECH' });
      else await this.failed(run, reason);
      return;
    }
    await unitOfWork.run(async () => {
      if (!(await generations.end(work, { status: 'READY', captionsId: made.unwrap().id }))) return Ok(undefined);
      await captions.add(made.unwrap());
      await scheduler.schedule(sweepUnusedFilesTaskOf('captions', ctx.now));
      return Ok(undefined);
    });
  }

  private async failed(run: WriteCaptionsRun, code: string): Promise<TaskOutcome> {
    const ended = await this.deps.generations.end({ ...run, id: run.generationId }, { status: 'FAILED', reason: 'FAILED' });
    if (ended) this.deps.logger.warn('article_captions_not_written', { productId: run.productId, videoId: run.videoId, code });
    return TaskOutcome.completed();
  }
}

/** The version that weighs least: every one of them sounds the same. */
const lightest = ({ versions }: ArticleVideo): ArticleVideo['versions'][number]['quality'] => versions.reduce((least, version) => (version.size < least.size ? version : least)).quality;
