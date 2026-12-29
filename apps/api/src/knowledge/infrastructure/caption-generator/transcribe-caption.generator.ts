import { BadRequestException, ConflictException, DeleteTranscriptionJobCommand, GetTranscriptionJobCommand, NotFoundException, StartTranscriptionJobCommand, TranscribeServiceException } from '@aws-sdk/client-transcribe';
import type { LanguageCode, TranscribeClient } from '@aws-sdk/client-transcribe';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { CaptionGeneratorRefusedError } from '../../application/ports/caption-generator.js';
import type { CaptionGenerator, CaptionWork, CaptionWorkState } from '../../application/ports/caption-generator.js';
import type { CaptionCue } from '../../domain/article-captions.js';
import type { ArticleLanguage } from '../../domain/article.js';
import { articleVideoKeyOf } from '../article-videos/s3-article-video.store.js';
import type { S3ArticleVideoStoreOptions } from '../article-videos/s3-article-video.store.js';

/** The Spanish of Latin America, which Amazon keeps under the United States, and the English most customers hear. */
const LANGUAGES: Readonly<Record<ArticleLanguage, LanguageCode>> = { es: 'es-US', en: 'en-US' };
const FILE_TIMEOUT_MS = 10_000;

const jobOf = (id: string): string => `tasuke-${id}`;

/**
 * ADR-0179 §7: Amazon Transcribe, reading the videos where `S3ArticleVideoStore` keeps them, in the same region. What it writes stays in a bucket of the service until its job is deleted, so
 * this needs no permission to write in ours. That Amazon does not learn from what is said is not asked here: it is a policy of the organization in AWS (docs/13).
 */
export class TranscribeCaptionGenerator implements CaptionGenerator {
  constructor(
    private readonly client: TranscribeClient,
    private readonly videos: Pick<S3ArticleVideoStoreOptions, 'bucket' | 'prefix'>,
    private readonly logger: AppLogger = new NestAppLogger(TranscribeCaptionGenerator.name),
  ) {}

  async start({ id, file, language }: CaptionWork): Promise<void> {
    const command = new StartTranscriptionJobCommand({
      TranscriptionJobName: jobOf(id),
      LanguageCode: LANGUAGES[language],
      MediaFormat: 'mp4',
      Media: { MediaFileUri: `s3://${this.videos.bucket}/${articleVideoKeyOf(this.videos.prefix, file)}` },
      Subtitles: { Formats: ['vtt'] },
    });
    try {
      await this.client.send(command);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw refusalOf(error, ['AccessDeniedException', 'BadRequestException']);
    }
  }

  async read(id: string): Promise<CaptionWorkState> {
    const job = await this.jobNamed(id);
    if (job === undefined) return { status: 'UNKNOWN' };
    if (job.TranscriptionJobStatus === 'FAILED') {
      this.logger.warn('caption_generator_job_failed', { reason: job.FailureReason ?? 'UNKNOWN' }); // one of Amazon's own texts, never what is said
      return { status: 'FAILED' };
    }
    if (job.TranscriptionJobStatus !== 'COMPLETED') return { status: 'WRITING' };
    const [address] = job.Subtitles?.SubtitleFileUris ?? [];
    return { status: 'WRITTEN', cues: address === undefined ? [] : cuesOf(await fileAt(address)) };
  }

  async forget(id: string): Promise<boolean> {
    try {
      await this.client.send(new DeleteTranscriptionJobCommand({ TranscriptionJobName: jobOf(id) }));
      return true;
    } catch (error) {
      if (!isMissing(error)) throw refusalOf(error, ['AccessDeniedException']);
      return (await this.jobNamed(id)) === undefined; // the same answer may be about one it is still writing
    }
  }

  private async jobNamed(id: string) {
    try {
      return (await this.client.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobOf(id) }))).TranscriptionJob;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw refusalOf(error, ['AccessDeniedException']);
    }
  }
}

/** Amazon answers one or the other for a job that is not there, and nothing else in these requests can be wrong. */
const isMissing = (error: unknown): boolean => error instanceof NotFoundException || error instanceof BadRequestException;

const refusalOf = (error: unknown, codes: readonly string[]): unknown => (error instanceof TranscribeServiceException && codes.includes(error.name) ? new CaptionGeneratorRefusedError(error.name) : error);

/** The address carries its own permission, so it is in no error. */
async function fileAt(address: string): Promise<string> {
  const response = await fetch(address, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The subtitles could not be read (${response.status})`);
  return response.text();
}

const TIMING = /^(\d{2,}):(\d{2}):(\d{2})\.(\d{3}) --> (\d{2,}):(\d{2}):(\d{2})\.(\d{3})/;
const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>' };
const msOf = ([hours, minutes, seconds, ms]: readonly string[]): number => ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(ms);

/** The lines of the `.vtt` Amazon writes: a number, the times and the words, and an empty line between one and the next. The domain judges them. */
function cuesOf(file: string): CaptionCue[] {
  return file.split(/\r?\n\r?\n/).flatMap((block) => {
    const lines = block.split(/\r?\n/);
    const at = lines.findIndex((line) => TIMING.test(line));
    const times = TIMING.exec(lines[at] ?? '')?.slice(1);
    if (times === undefined) return [];
    const text = lines.slice(at + 1).join('\n').replaceAll(/&(amp|lt|gt);/g, (_, name: string) => SIGNS[name] ?? '').trim();
    return [{ start: msOf(times.slice(0, 4)), end: msOf(times.slice(4)), text }];
  });
}
