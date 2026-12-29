import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { articleFileSchema } from './article-file.schema.js';
import type { ArticleFileDoc } from './article-file.schema.js';

export const ARTICLE_CAPTIONS_COLLECTION = 'article_captions';

export interface CaptionCueDoc {
  start: number;
  end: number;
  text: string;
}

/** The subtitles of one video in one language (ADR-0179 §5). They are their row: there are no bytes anywhere else. What they say is never in a log, an event or the audit trail. */
export interface ArticleCaptionsDoc extends ArticleFileDoc {
  videoId: Binary;
  /** How many `cues` there are, to say it without reading them. */
  lines: number;
  cues: CaptionCueDoc[];
}

const number = { type: Number, required: true } as const;

export const ArticleCaptionsSchema = articleFileSchema<ArticleCaptionsDoc>(ARTICLE_CAPTIONS_COLLECTION, {
  videoId: { type: Schema.Types.UUID, required: true },
  lines: number,
  cues: { type: [new Schema<CaptionCueDoc>({ start: number, end: number, text: { type: String, required: true } }, { _id: false })], required: true },
});
