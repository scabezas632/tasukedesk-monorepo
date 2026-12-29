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

/** The subtitles a service was asked to write for the video (ADR-0179 §7). */
export interface CaptionGenerationDoc {
  id: Binary;
  language: 'es' | 'en';
  requestedAt: Date;
  requestedBy: Binary | null;
  status: 'WRITING' | 'READY' | 'FAILED';
  /** Once `READY`. */
  captionsId: Binary | null;
  /** Once `FAILED`. */
  reason: 'NO_SPEECH' | 'FAILED' | null;
}

/** One video of a product (ADR-0170 §1); its bytes are in the `ArticleVideoStore`, one file per version. Never an address nor the name of the service that keeps them. */
export interface ArticleVideoDoc extends ArticleFileDoc {
  /** The video whose picture it has (ADR-0179 §6). Absent, in one of before there were any: `null`. */
  pictureOf?: Binary | null;
  duration: number;
  versions: ArticleVideoVersionDoc[];
  readyAt: Date | null;
  /** Absent in most: nobody asked. */
  generation?: CaptionGenerationDoc;
}

const number = { type: Number, required: true } as const;
const uuid = { type: Schema.Types.UUID, default: null } as const;

const captionGenerationSchema = new Schema<CaptionGenerationDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    language: { type: String, required: true },
    requestedAt: { type: Date, required: true },
    requestedBy: uuid,
    status: { type: String, required: true },
    captionsId: uuid,
    reason: { type: String, default: null },
  },
  { _id: false },
);

export const ArticleVideoSchema = articleFileSchema<ArticleVideoDoc>(ARTICLE_VIDEOS_COLLECTION, {
  pictureOf: uuid,
  duration: number,
  versions: { type: [new Schema<ArticleVideoVersionDoc>({ quality: { type: String, required: true }, width: number, height: number, size: number }, { _id: false })], required: true },
  readyAt: { type: Date, default: null },
  generation: { type: captionGenerationSchema, required: false },
});
