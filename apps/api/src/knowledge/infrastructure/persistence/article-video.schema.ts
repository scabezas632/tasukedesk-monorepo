import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { Schema } from 'mongoose';
import { articleFileSchema } from './article-file.schema.js';
import type { ArticleFileDoc } from './article-file.schema.js';

export const ARTICLE_VIDEOS_COLLECTION = 'article_videos';

export interface ArticleVideoVersionDoc {
  quality: '1080p' | '720p' | '480p';
  width: number;
  height: number;
  size: number;
}

/** One video of a product (ADR-0170 §1); its bytes are in the `ArticleVideoStore`, one file per version. Never an address nor the name of the service that keeps them. */
export interface ArticleVideoDoc extends ArticleFileDoc {
  /** The video whose picture it has (ADR-0179 §6). Absent, in one of before there were any: `null`. */
  pictureOf?: Binary | null;
  duration: number;
  versions: ArticleVideoVersionDoc[];
  readyAt: Date | null;
}

const number = { type: Number, required: true } as const;

export const ArticleVideoSchema = articleFileSchema<ArticleVideoDoc>(ARTICLE_VIDEOS_COLLECTION, {
  pictureOf: { type: Schema.Types.UUID, default: null },
  duration: number,
  versions: { type: [new Schema<ArticleVideoVersionDoc>({ quality: { type: String, required: true }, width: number, height: number, size: number }, { _id: false })], required: true },
  readyAt: { type: Date, default: null },
});
