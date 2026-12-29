import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { captionGeneratorOf, parseCaptionGeneratorEnv } from '../caption-generator.config.js';
import { TranscribeCaptionGenerator } from '../transcribe-caption.generator.js';

const VIDEOS = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'tasuke-files', ARTICLE_VIDEO_S3_REGION: 'eu-west-1' };
const TRANSCRIBE = { ...VIDEOS, ARTICLE_CAPTIONS_GENERATOR: 'transcribe' };

describe('who writes the subtitles of the videos (ADR-0179 §7)', () => {
  it('is nobody until somebody connects a service, even with the videos in AWS', () => {
    for (const env of [{}, VIDEOS, { ...VIDEOS, ARTICLE_CAPTIONS_GENERATOR: ' ' }]) expect(parseCaptionGeneratorEnv(env)).toEqual({});
    expect(captionGeneratorOf({}).isNone()).toBe(true);
  });

  it('is Amazon Transcribe, in the region and over the files of the videos', () => {
    const config = parseCaptionGeneratorEnv({ ...TRANSCRIBE, ARTICLE_CAPTIONS_GENERATOR: ' Transcribe ' });
    expect(config).toEqual({ transcribe: { region: 'eu-west-1', bucket: 'tasuke-files', prefix: 'videos' } });
    expect(captionGeneratorOf(config).unwrap()).toBeInstanceOf(TranscribeCaptionGenerator);
  });

  it.each([
    ['another service', { ...VIDEOS, ARTICLE_CAPTIONS_GENERATOR: 'whisper' }],
    ['no videos', { ARTICLE_CAPTIONS_GENERATOR: 'transcribe' }],
    ['the videos out of AWS, where Amazon does not reach them', { ...TRANSCRIBE, ARTICLE_VIDEO_S3_ENDPOINT: 'https://files.example.test' }],
  ])('refuses %s, naming the variable', (_name, env) => {
    expect(() => parseCaptionGeneratorEnv(env)).toThrow(new InvalidEnvironmentError(['ARTICLE_CAPTIONS_GENERATOR']));
  });
});
