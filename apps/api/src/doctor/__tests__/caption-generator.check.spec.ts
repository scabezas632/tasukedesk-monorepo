import { TranscribeClient } from '@aws-sdk/client-transcribe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeTranscribeServer } from '../../../test/support/fake-transcribe-server.js';
import type { TranscribeOperation } from '../../../test/support/fake-transcribe-server.js';
import { CaptionGeneratorRefusedError } from '../../knowledge/application/ports/caption-generator.js';
import { TranscribeCaptionGenerator } from '../../knowledge/infrastructure/caption-generator/transcribe-caption.generator.js';
import { checkCaptionGenerator } from '../checks/caption-generator.check.js';

const SERVICE = 'Amazon Transcribe (us-east-1)';

describe('checkCaptionGenerator (ADR-0179 §7)', () => {
  let server: FakeTranscribeServer;
  let endpoint: string;
  const check = () => {
    const client = new TranscribeClient({ region: 'us-east-1', endpoint, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });
    return checkCaptionGenerator(new TranscribeCaptionGenerator(client, { bucket: 'example-videos', prefix: 'videos' }), SERVICE);
  };
  beforeEach(async () => {
    server = new FakeTranscribeServer();
    endpoint = await server.start();
  });
  afterEach(() => server.stop());

  it('passes when the service refuses the video it is asked for, which does not exist, for that and nothing else', async () => {
    server.refuse.set('StartTranscriptionJob', { status: 400, code: 'BadRequestException' });
    expect(await check()).toEqual([{ check: 'captions', status: 'ok', code: 'CAPTION_GENERATOR_READY', facts: { service: SERVICE } }]);
    expect(server.names()).toEqual([]);
  });

  it('passes too when the service takes it and only fails later', async () => {
    expect((await check()).map(({ code }) => code)).toEqual(['CAPTION_GENERATOR_READY']);
    expect(server.started[0]?.Media.MediaFileUri).toMatch(/^s3:\/\/example-videos\/videos\/[0-9a-f-]{36}\/article-videos\/[0-9a-f-]{36}\/480p$/);
  });

  it('names each permission the role lacks', async () => {
    const operations: TranscribeOperation[] = ['StartTranscriptionJob', 'GetTranscriptionJob', 'DeleteTranscriptionJob'];
    for (const operation of operations) server.refuse.set(operation, { status: 400, code: 'AccessDeniedException' });
    expect(await check()).toEqual(operations.map((operation) => ({ check: 'captions', status: 'fail', code: 'CAPTION_GENERATOR_FAILED', facts: { service: SERVICE, permission: `transcribe:${operation}`, error: 'AccessDeniedException' } })));
    server.refuse.clear();
    server.refuse.set('DeleteTranscriptionJob', { status: 400, code: 'AccessDeniedException' });
    expect((await check()).map(({ facts }) => facts?.['permission'])).toEqual(['transcribe:DeleteTranscriptionJob']);
  });

  it('says once that the keys of the API are not good, whatever the service calls it', async () => {
    for (const operation of ['StartTranscriptionJob', 'GetTranscriptionJob', 'DeleteTranscriptionJob'] as const) server.refuse.set(operation, { status: 400, code: 'UnrecognizedClientException' });
    expect(await check()).toEqual([{ check: 'captions', status: 'fail', code: 'CAPTION_GENERATOR_FAILED', facts: { service: SERVICE, permission: 'transcribe:StartTranscriptionJob', error: 'UnrecognizedClientException' } }]);
  });

  it('takes only a refusal about the video for a good answer', async () => {
    const refusing = { start: () => Promise.reject(new CaptionGeneratorRefusedError('SubscriptionRequiredException')), read: () => Promise.resolve({ status: 'UNKNOWN' as const }), forget: () => Promise.resolve(true) };
    expect(await checkCaptionGenerator(refusing, SERVICE)).toMatchObject([{ status: 'fail', facts: { permission: 'transcribe:StartTranscriptionJob', error: 'SubscriptionRequiredException' } }]);
  });

  it('says once that the service does not answer', async () => {
    await server.stop();
    const [failure, ...more] = await check();
    expect(failure).toMatchObject({ status: 'fail', code: 'CAPTION_GENERATOR_FAILED', facts: { permission: 'transcribe:StartTranscriptionJob' } });
    expect(String(failure?.facts?.['error'])).toContain('ECONNREFUSED');
    expect(more).toEqual([]);
    server = new FakeTranscribeServer(); // `afterEach` stops this one
  });
});
