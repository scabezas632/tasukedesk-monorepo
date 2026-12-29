import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeCaptionGenerator } from '../../../../test/fakes/fake-caption-generator.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryCaptionGenerationRepository } from '../../../../test/fakes/in-memory-caption-generation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { CaptionCue } from '../../domain/article-captions.js';
import { CaptionGeneratorNotConfiguredError } from '../../domain/article-captions.errors.js';
import { ArticleVideoNotFoundError } from '../../domain/article-video.errors.js';
import { newArticleVideo } from '../../domain/article-video.js';
import type { ArticleVideo } from '../../domain/article-video.js';
import { ArticleNotAllowedError } from '../../domain/article.errors.js';
import { CAPTION_GENERATION_LIMIT_MS } from '../../domain/caption-generation.js';
import { DiscardCaptionGeneration, GenerateArticleCaptions, ReadCaptionGeneration, WRITE_CAPTIONS_ATTEMPTS, WRITE_CAPTIONS_TASK, WriteGeneratedCaptions } from '../caption-generation.js';
import type { WriteCaptionsRun } from '../caption-generation.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { CaptionGeneratorRefusedError } from '../ports/caption-generator.js';
import { SWEEP_UNUSED_FILES_TASKS } from '../sweep-unused-article-files.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-29T12:00:00.000Z');
const CUES: readonly CaptionCue[] = [{ start: 0, end: 1500, text: 'Hola.' }, { start: 1500, end: 4000, text: 'Abre tu perfil.' }];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const author = dojo('AUTHOR');
const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };
const outsider = dojo('EDITOR', OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

describe('the subtitles a service writes (ADR-0179 §7)', () => {
  let videos: InMemoryArticleVideoRepository;
  let captions: InMemoryArticleCaptionsRepository;
  let generations: InMemoryCaptionGenerationRepository;
  let service: FakeCaptionGenerator;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let video: string;
  const policy = new KnowledgeAccessPolicy();
  const unitOfWork = new InMemoryUnitOfWork();

  const addedVideo = async (ready = true, picture?: ArticleVideo): Promise<string> => {
    const versions = [{ quality: '720p', width: 1280, height: 720, size: 20 }, { quality: '480p', width: 854, height: 480, size: 10 }] as const;
    const made = expectOk(newArticleVideo({ productId: PRODUCT, duration: 90, versions }, contexts.create({ actor: author }), picture));
    await videos.add(made);
    if (ready) await videos.markReady(made.id, clock.now());
    return made.id;
  };

  beforeEach(async () => {
    clock = new FakeClock(NOW);
    const ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    [videos, captions, service, scheduler, logger] = [new InMemoryArticleVideoRepository(), new InMemoryArticleCaptionsRepository(), new FakeCaptionGenerator(), new InMemoryScheduler(ids), new FakeAppLogger()];
    generations = new InMemoryCaptionGenerationRepository(videos);
    video = await addedVideo();
  });

  const generate = (actor: ActorRef = author, videoId = video, language: 'es' | 'en' = 'es', connected = true) =>
    new GenerateArticleCaptions({ generations, videos, generator: connected ? Some(service) : None, policy, scheduler, unitOfWork, contexts, clock }).execute({ actor, productId: PRODUCT, videoId, language });
  const read = (actor: ActorRef = author, videoId = video) => new ReadCaptionGeneration({ generations, captions, policy, clock }).execute({ actor, productId: PRODUCT, videoId });
  const discard = (actor: ActorRef = author, videoId = video) => new DiscardCaptionGeneration({ generations, policy }).execute({ actor, productId: PRODUCT, videoId });
  /** The run of the task that was scheduled last. */
  const run = (attempt = 1, connected = true) => {
    const { payload } = scheduler.pending().filter(({ type }) => type === WRITE_CAPTIONS_TASK).at(-1)!;
    const work = { ...payload, since: new Date(payload['since'] as string) } as unknown as Pick<WriteCaptionsRun, 'generationId' | 'productId' | 'videoId' | 'since'>;
    return new WriteGeneratedCaptions({ generations, videos, captions, generator: connected ? Some(service) : None, scheduler, unitOfWork, contexts, clock, logger }).execute({ tenantId: TEST_TENANT_ID, attempt, ...work });
  };
  const again = () => expect.objectContaining({ kind: 'RESCHEDULED' }) as TaskOutcome;

  describe('asking for them', () => {
    it('says that they are being written, and leaves the work for the scheduler', async () => {
      expect(expectOk(await generate(author, video.toUpperCase()))).toEqual({ status: 'WRITING', language: 'es', captions: null, reason: null });
      expect(scheduler.pending()).toMatchObject([{ type: WRITE_CAPTIONS_TASK, runAt: NOW, payload: { productId: PRODUCT, videoId: video, since: NOW.toISOString() } }]);
      expect(service.started).toEqual([]);
      expect(expectOk(await read())).toMatchObject({ status: 'WRITING' });
    });

    it('asked again while they are being written, it is the same work', async () => {
      await generate();
      expect(expectOk(await generate())).toMatchObject({ status: 'WRITING' });
      expect(scheduler.pending()).toHaveLength(1);
    });

    it('asked in another language, the last one counts', async () => {
      await generate();
      expect(expectOk(await generate(author, video, 'en'))).toMatchObject({ language: 'en' });
      expect(scheduler.pending()).toHaveLength(2);
    });

    it.each<[string, ActorRef]>([['somebody who only reads', reader], ['an editor of another product', outsider], ['a customer', customer]])('refuses %s everything', async (_name, actor) => {
      expectErr(await generate(actor), ArticleNotAllowedError);
      expect(scheduler.pending()).toEqual([]);
      await generate();
      expectErr(await read(actor), ArticleNotAllowedError);
      expectErr(await discard(actor), ArticleNotAllowedError);
      expect(expectOk(await read())).toMatchObject({ status: 'WRITING' });
    });

    it('is refused without a service, and for a video that is not there whole', async () => {
      expectErr(await generate(author, video, 'es', false), CaptionGeneratorNotConfiguredError);
      expectErr(await generate(author, await addedVideo(false)), ArticleVideoNotFoundError);
      expectErr(await generate(author, 'nada'), ArticleVideoNotFoundError);
      expect(scheduler.pending()).toEqual([]);
    });
  });

  describe('writing them', () => {
    it('gives the service the lightest version, waits for it, and leaves a draft beside the video', async () => {
      await generate();
      expect(await run()).toEqual(again());
      expect(service.started).toMatchObject([{ file: { tenantId: TEST_TENANT_ID, videoId: video, quality: '480p' }, language: 'es' }]);
      expect(await run()).toEqual(again());
      expect(service.started).toHaveLength(1);

      service.ends({ status: 'WRITTEN', cues: [...CUES, { start: 95_000, end: 96_000, text: 'Una línea que empieza después del video.' }] });
      expect(await run()).toEqual(TaskOutcome.completed());
      const [kept] = captions.all();
      expect(kept).toMatchObject({ productId: PRODUCT, videoId: video, cues: CUES, createdBy: null });
      expect(expectOk(await read())).toEqual({ status: 'READY', language: 'es', captions: { id: kept?.id, videoId: video, lines: 2 }, reason: null });
      expect(service.forgotten).toEqual([service.started[0]?.id]);
      expect(scheduler.pending().map(({ type }) => type)).toContain(SWEEP_UNUSED_FILES_TASKS.captions);
    });

    it('writes what is heard in another language for the video of the article', async () => {
      const audio = await addedVideo(true, videos.all()[0]);
      await generate(author, audio, 'en');
      await run();
      service.ends({ status: 'WRITTEN', cues: CUES });
      await run();
      expect(service.started[0]).toMatchObject({ file: { videoId: audio }, language: 'en' });
      expect(expectOk(await read(author, audio))).toMatchObject({ status: 'READY', captions: { videoId: video } });
      expect(expectOk(await read())).toBeNull();
    });

    it.each<[string, Parameters<FakeCaptionGenerator['ends']>[0], string]>([
      ['nobody speaks', { status: 'WRITTEN', cues: [] }, 'NO_SPEECH'],
      ['the service fails', { status: 'FAILED' }, 'FAILED'],
      ['what it writes is not subtitles', { status: 'WRITTEN', cues: [{ start: 5, end: 5, text: 'x' }] }, 'FAILED'],
    ])('says so when %s, and leaves nothing there', async (_name, state, reason) => {
      await generate();
      await run();
      service.ends(state);
      expect(await run()).toEqual(TaskOutcome.completed());
      expect(expectOk(await read())).toEqual({ status: 'FAILED', language: 'es', captions: null, reason });
      expect([captions.all(), service.forgotten]).toEqual([[], [service.started[0]?.id]]);
    });

    it('fails at once when the service refuses it, and says why in the log', async () => {
      await generate();
      service.failures.push(new CaptionGeneratorRefusedError('AccessDeniedException'));
      expect(await run()).toEqual(again());
      expect(expectOk(await read())).toMatchObject({ status: 'FAILED', reason: 'FAILED' });
      expect(logger.lines()).toEqual([{ event: 'article_captions_not_written', fields: { productId: PRODUCT, videoId: video, code: 'AccessDeniedException' } }]);
    });

    it('tries again after any other error, and fails with the last try', async () => {
      await generate();
      service.failures.push(new Error('network'), new Error('network'));
      await expect(run()).rejects.toThrow('network');
      expect(expectOk(await read())).toMatchObject({ status: 'WRITING' });
      expect(await run(WRITE_CAPTIONS_ATTEMPTS)).toEqual(again());
      expect(expectOk(await read())).toMatchObject({ status: 'FAILED' });
      expect(await run()).toEqual(TaskOutcome.completed()); // there was nothing to delete
      expect(service.started).toEqual([]);
    });

    it('gives up a service that never ends, whoever asks', async () => {
      await generate();
      await run();
      clock.advance({ minutes: CAPTION_GENERATION_LIMIT_MS / 60_000 });
      expect(expectOk(await read())).toMatchObject({ status: 'FAILED', reason: 'FAILED' });
      expect(expectOk(await generate())).toMatchObject({ status: 'WRITING' });
      expect(scheduler.pending()).toHaveLength(2);
    });

    describe('leaves nothing of what is said in the service', () => {
      const deleted = () => expect(service.forgotten).toEqual([service.started[0]?.id]);

      it('when it ends too late', async () => {
        await generate();
        await run();
        clock.advance({ minutes: CAPTION_GENERATION_LIMIT_MS / 60_000 });
        expect(await run()).toEqual(again());
        expect((await generations.find(PRODUCT, video)).unwrap().state).toEqual({ status: 'FAILED', reason: 'FAILED' });
        expect(service.forgotten).toEqual([]);
        service.ends({ status: 'WRITTEN', cues: CUES });
        expect(await run()).toEqual(TaskOutcome.completed());
        expect(captions.all()).toEqual([]);
        deleted();
      });

      it('when what it wrote cannot be read', async () => {
        await generate();
        await run();
        service.ends({ status: 'WRITTEN', cues: CUES });
        service.failures.push(new Error('503'));
        expect(await run(WRITE_CAPTIONS_ATTEMPTS)).toEqual(again());
        expect(expectOk(await read())).toMatchObject({ status: 'FAILED' });
        expect(await run()).toEqual(TaskOutcome.completed());
        deleted();
      });

      it('when it could not delete it at first, and the subtitles are there meanwhile', async () => {
        await generate();
        await run();
        service.ends({ status: 'WRITTEN', cues: CUES });
        service.refusals.push(new Error('network'), new Error('network'));
        await expect(run()).rejects.toThrow('network');
        expect(expectOk(await read())).toMatchObject({ status: 'READY' });
        expect(await run(WRITE_CAPTIONS_ATTEMPTS)).toEqual(again());
        expect(await run()).toEqual(TaskOutcome.completed());
        expect([expectOk(await read())?.status, captions.all().length]).toEqual(['READY', 1]);
        deleted();
      });

      it.each<[string, () => void, string]>([
        ['it never ends', () => undefined, 'STILL_WRITING'],
        ['it may not delete', () => { service.ends({ status: 'FAILED' }); service.refusals.push(new CaptionGeneratorRefusedError('AccessDeniedException')); }, 'AccessDeniedException'],
      ])('or says so in the log, a day later, when %s', async (_name, meanwhile, code) => {
        await generate();
        await run();
        expectOk(await discard());
        clock.advance({ minutes: 24 * 60 - 1 });
        expect(await run()).toEqual(again());
        clock.advance({ minutes: 1 });
        meanwhile();
        expect(await run()).toEqual(TaskOutcome.completed());
        expect(logger.lines()).toEqual([{ event: 'article_captions_not_deleted', fields: { productId: PRODUCT, videoId: video, code } }]);
      });
    });

    it('fails when the service was disconnected meanwhile', async () => {
      await generate();
      expect(await run(1, false)).toEqual(TaskOutcome.completed());
      expect(expectOk(await read())).toMatchObject({ status: 'FAILED' });
    });
  });

  describe('changing one’s mind', () => {
    it('cancelled before it started, the service hears nothing', async () => {
      await generate();
      expectOk(await discard());
      expect(await run()).toEqual(TaskOutcome.completed());
      expect([expectOk(await read()), service.started]).toEqual([null, []]);
    });

    it('cancelled while it writes, what comes out is deleted and shown to nobody', async () => {
      await generate();
      await run();
      expectOk(await discard());
      expect(await run()).toEqual(again()); // a service does not delete what it is still writing
      service.ends({ status: 'WRITTEN', cues: CUES });
      expect(await run()).toEqual(TaskOutcome.completed());
      expect([expectOk(await read()), captions.all(), service.forgotten]).toEqual([null, [], [service.started[0]?.id]]);
    });

    it('discards a draft that waits, and there is none once its subtitles are gone', async () => {
      await generate();
      await run();
      service.ends({ status: 'WRITTEN', cues: CUES });
      await run();
      await captions.delete(captions.all()[0]!.id);
      expect(expectOk(await read())).toBeNull();
      expectOk(await discard());
      expect((await generations.find(PRODUCT, video)).isNone()).toBe(true);
      expectOk(await discard());
    });

    it('goes with its video', async () => {
      await generate();
      await run();
      await videos.delete(video);
      service.ends({ status: 'WRITTEN', cues: CUES });
      expect(await run()).toEqual(TaskOutcome.completed());
      expect([captions.all(), service.forgotten]).toEqual([[], [service.started[0]?.id]]);
      expect(expectOk(await read())).toBeNull();
    });
  });
});
