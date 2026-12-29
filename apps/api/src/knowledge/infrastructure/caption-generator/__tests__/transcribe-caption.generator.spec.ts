import { TranscribeClient } from '@aws-sdk/client-transcribe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeTranscribeServer } from '../../../../../test/support/fake-transcribe-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { CaptionGeneratorRefusedError } from '../../../application/ports/caption-generator.js';
import type { CaptionWork } from '../../../application/ports/caption-generator.js';
import { TranscribeCaptionGenerator } from '../transcribe-caption.generator.js';

const VIDEO = '00000000-0000-7000-8000-0000000000d1';
const ID = '00000000-0000-7000-8000-0000000000f1';
const WORK: CaptionWork = { id: ID, file: { tenantId: TEST_TENANT_ID, videoId: VIDEO, quality: '480p' }, language: 'es' };
const FILE = 'WEBVTT\n\n1\n00:00:00.040 --> 00:00:02.500\nHola, y bienvenido\n\n2\n00:00:02.500 --> 01:00:04.000\na «Compras &amp; pagos»\ncon a &lt; b\n';

describe('the subtitles that Amazon Transcribe writes (ADR-0179 §7)', () => {
  let server: FakeTranscribeServer;
  let logger: FakeAppLogger;
  let generator: TranscribeCaptionGenerator;
  beforeEach(async () => {
    server = new FakeTranscribeServer();
    logger = new FakeAppLogger();
    const client = new TranscribeClient({ region: 'eu-west-1', endpoint: await server.start(), credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });
    generator = new TranscribeCaptionGenerator(client, { bucket: 'tasuke-videos', prefix: 'videos' }, logger);
  });
  afterEach(() => server.stop());

  it.each([['es', 'es-US'], ['en', 'en-US']] as const)('gives it the file of the bucket and the language that is spoken: %s', async (language, code) => {
    await generator.start({ ...WORK, language });
    expect(server.started).toEqual([
      {
        TranscriptionJobName: `tasuke-${ID}`,
        LanguageCode: code,
        MediaFormat: 'mp4',
        Media: { MediaFileUri: `s3://tasuke-videos/videos/${TEST_TENANT_ID}/article-videos/${VIDEO}/480p` },
        Subtitles: { Formats: ['vtt'] },
      },
    ]);
    expect(await generator.read(ID)).toEqual({ status: 'WRITING' });
  });

  it('asked twice, it is one job', async () => {
    await generator.start(WORK);
    await generator.start(WORK);
    expect(server.started).toHaveLength(1);
  });

  it('reads what it wrote, and deletes it', async () => {
    await generator.start(WORK);
    expect(await generator.forget(ID)).toBe(false);
    expect(server.names()).toEqual([`tasuke-${ID}`]);
    server.complete(FILE);
    expect(await generator.read(ID)).toEqual({
      status: 'WRITTEN',
      cues: [{ start: 40, end: 2500, text: 'Hola, y bienvenido' }, { start: 2500, end: 3_604_000, text: 'a «Compras & pagos»\ncon a < b' }],
    });
    expect(await generator.forget(ID)).toBe(true);
    expect(server.names()).toEqual([]);
    expect(await generator.read(ID)).toEqual({ status: 'UNKNOWN' });
    expect(await generator.forget(ID)).toBe(true);
  });

  it('says that it may not delete, even with nothing to delete: the installation is checked with that', async () => {
    server.refuse.set('DeleteTranscriptionJob', { status: 400, code: 'AccessDeniedException' });
    await expect(generator.forget(ID)).rejects.toEqual(new CaptionGeneratorRefusedError('AccessDeniedException'));
  });

  it('answers no line when nobody speaks: it leaves no file', async () => {
    await generator.start(WORK);
    server.complete();
    expect(await generator.read(ID)).toEqual({ status: 'WRITTEN', cues: [] });
  });

  it('says that it failed, and leaves why in the log', async () => {
    await generator.start(WORK);
    server.fail('Unsupported media format');
    expect(await generator.read(ID)).toEqual({ status: 'FAILED' });
    expect(logger.lines()).toEqual([{ event: 'caption_generator_job_failed', fields: { reason: 'Unsupported media format' } }]);
  });

  it('tells a job that is not there however Amazon says it', async () => {
    server.refuse.set('GetTranscriptionJob', { status: 400, code: 'BadRequestException' });
    expect(await generator.read(ID)).toEqual({ status: 'UNKNOWN' });
  });

  it.each(['AccessDeniedException', 'BadRequestException'])('says that it is refused for good: %s', async (code) => {
    server.refuse.set('StartTranscriptionJob', { status: 400, code });
    await expect(generator.start(WORK)).rejects.toEqual(new CaptionGeneratorRefusedError(code));
  });

  it('says that it may not look at the jobs', async () => {
    server.refuse.set('GetTranscriptionJob', { status: 400, code: 'AccessDeniedException' });
    await expect(generator.read(ID)).rejects.toBeInstanceOf(CaptionGeneratorRefusedError);
  });

  it.each([[400, 'LimitExceededException'], [500, 'InternalFailureException']])('leaves for another moment what may go away: %i %s', async (status, code) => {
    server.refuse.set('StartTranscriptionJob', { status, code });
    await expect(generator.start(WORK)).rejects.toMatchObject({ name: code });
    server.refuse.clear();
    await generator.start(WORK);
    server.complete(FILE);
    server.fileStatus = 503;
    await expect(generator.read(ID)).rejects.toThrow('The subtitles could not be read (503)');
  });
});
