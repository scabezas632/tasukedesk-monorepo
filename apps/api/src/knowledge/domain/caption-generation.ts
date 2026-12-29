import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ArticleVideo } from './article-video.js';
import type { ArticleLanguage } from './article.js';

/** How long a service may take to write the subtitles of a video before it is given up. One of half an hour takes minutes. */
export const CAPTION_GENERATION_LIMIT_MS = 2 * 60 * 60 * 1000;

/** `NO_SPEECH`: nobody speaks in it. `FAILED`: anything else, which asking again may solve. */
export type CaptionGenerationFailure = 'NO_SPEECH' | 'FAILED';
export type CaptionGenerationEnd = { readonly status: 'READY'; readonly captionsId: string } | { readonly status: 'FAILED'; readonly reason: CaptionGenerationFailure };
export type CaptionGenerationState = { readonly status: 'WRITING' } | CaptionGenerationEnd;

/**
 * ADR-0179 §7: the subtitles of a video that a service was asked to write, in the language that is spoken in it. A video has one at a time, the last one asked for. What comes out of it waits
 * beside the video until somebody reviews it: it never touches an article.
 */
export interface CaptionGeneration {
  readonly id: string;
  readonly productId: string;
  /** The video that is listened to: that of the article, or it heard in another language. */
  readonly videoId: string;
  readonly language: ArticleLanguage;
  readonly requestedAt: Date;
  readonly requestedBy: string | null;
  readonly state: CaptionGenerationState;
}

export const newCaptionGeneration = (video: Pick<ArticleVideo, 'id' | 'productId'>, language: ArticleLanguage, ctx: DomainContext): CaptionGeneration => ({
  id: ctx.nextId(),
  productId: video.productId,
  videoId: video.id,
  language,
  requestedAt: ctx.now,
  requestedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null,
  state: { status: 'WRITING' },
});

/** How it goes at `now`: one that takes too long failed, even if whoever was to say so could not. */
export const generationStateAt = ({ state, requestedAt }: Pick<CaptionGeneration, 'state' | 'requestedAt'>, now: Date): CaptionGenerationState =>
  state.status === 'WRITING' && now.getTime() - requestedAt.getTime() >= CAPTION_GENERATION_LIMIT_MS ? { status: 'FAILED', reason: 'FAILED' } : state;
