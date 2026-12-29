import { TranscribeClient } from '@aws-sdk/client-transcribe';
import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { readVariable } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { CaptionGenerator } from '../../application/ports/caption-generator.js';
import { parseArticleVideoStoreEnv } from '../article-videos/article-video-store.config.js';
import { TranscribeCaptionGenerator } from './transcribe-caption.generator.js';

/**
 * Who writes the subtitles of the videos (ADR-0179 §7): `ARTICLE_CAPTIONS_GENERATOR`, `transcribe` (Amazon Transcribe) for now. Unset, nobody, and Dojo does not offer it. It reads the videos
 * where they are, so they have to be in S3 of AWS itself. Credentials are never configured here: the default chain of the SDK finds them, the same as for the videos.
 */
export interface CaptionGeneratorConfig {
  readonly transcribe?: { readonly region: string; readonly bucket: string; readonly prefix: string };
}

export function parseCaptionGeneratorEnv(env: NodeJS.ProcessEnv): CaptionGeneratorConfig {
  const service = readVariable(env, 'ARTICLE_CAPTIONS_GENERATOR').toLowerCase();
  if (service === '') return {};
  const { s3 } = parseArticleVideoStoreEnv(env);
  if (service !== 'transcribe' || s3 === undefined || s3.endpoint !== undefined) throw new InvalidEnvironmentError(['ARTICLE_CAPTIONS_GENERATOR']);
  return { transcribe: { region: s3.region, bucket: s3.bucket, prefix: s3.prefix } };
}

/** The service as whoever runs the installation reads it. */
export const captionGeneratorLabel = ({ region }: NonNullable<CaptionGeneratorConfig['transcribe']>): string => `Amazon Transcribe (${region})`;

export const captionGeneratorConfig = registerAs('captionGenerator', (): CaptionGeneratorConfig => parseCaptionGeneratorEnv(process.env));

export const captionGeneratorOf = ({ transcribe }: CaptionGeneratorConfig): Option<CaptionGenerator> =>
  transcribe === undefined ? None : Some(new TranscribeCaptionGenerator(new TranscribeClient({ region: transcribe.region }), transcribe));
