import { articleCaptionsSchema, articleSchema, captionGenerationSchema, knowledgeProductListSchema, videoCaptionGenerationSchema } from '@tasuke/contracts';
import type { VideoCaptionGeneration } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { FakeCaptionGenerator } from './fakes/fake-caption-generator.js';
import { academyWorld } from './support/academy-world.js';
import type { Headers } from './support/ticketing-world.js';
import { addVideo, videoBucket } from './support/video-bucket.js';

const CUES = [{ start: 0, end: 1500, text: 'Hola.' }, { start: 1500, end: 4000, text: 'Abre tu perfil.' }];

/** ADR-0179 §7 through the real app: only the service that listens is a fake one. */
describe('the subtitles a service writes, through the app (ADR-0179 §7)', () => {
  const service = new FakeCaptionGenerator();
  const bucket = videoBucket((): Date => w.clock.now());
  const { w, people, drafted } = academyWorld({ articleVideos: bucket.config, captionGenerator: service, scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let editor: Headers;
  let video: string;
  beforeEach(async () => {
    ({ editor } = people());
    video = await addVideo((path) => w.as(w.http.post(path), editor), w.productA);
  });

  const generation = (method: 'get' | 'post' | 'delete', who: Headers = editor, id = video) => w.as(w.http[method](`/v1/knowledge/products/${w.productA}/videos/${id}/caption-generation`), who);
  const ask = (who: Headers = editor, id = video) => generation('post', who, id).send({ language: 'es' });
  const state = async (): Promise<VideoCaptionGeneration['generation']> => videoCaptionGenerationSchema.parse((await generation('get').expect(200)).body).generation;
  /** What the scheduler does once the next look at the service is due. */
  const look = async (): Promise<void> => {
    w.clock.advance({ seconds: 10 });
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
  };

  it('are a draft beside the video, which an article names once somebody reviewed it', async () => {
    expect(knowledgeProductListSchema.parse((await w.as(w.http.get('/v1/knowledge/products'), editor).expect(200)).body).captionGenerator).toBe(true);
    expect(await state()).toBeNull();
    expect(captionGenerationSchema.parse((await ask().expect(202)).body)).toEqual({ status: 'WRITING', language: 'es', captions: null, reason: null });
    await look();
    expect(service.started.at(-1)).toMatchObject({ file: { videoId: video, quality: '480p' }, language: 'es' });
    service.ends({ status: 'WRITTEN', cues: CUES });
    await look();

    const ready = await state();
    expect(ready).toMatchObject({ status: 'READY', captions: { videoId: video, lines: 2 } });
    const captions = ready?.captions?.id ?? '';
    expect(articleCaptionsSchema.parse((await w.as(w.http.get(`/v1/knowledge/products/${w.productA}/videos/${video}/captions/${captions}`), editor).expect(200)).body).cues).toEqual(CUES);
    const id = await drafted({ video: { id: video, coverId: null }, captions });
    expect(articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body).draft?.captions).toEqual(ready?.captions);

    await generation('delete').expect(204);
    await generation('delete').expect(204);
    expect(await state()).toBeNull();
    expect(await w.count('article_captions')).toBe(1); // the ones an article names stay
  });

  it('cancelled while they are being written, they never arrive', async () => {
    await ask().expect(202);
    await look();
    await generation('delete').expect(204);
    service.ends({ status: 'WRITTEN', cues: CUES });
    await look();
    expect([await state(), await w.count('article_captions'), service.forgotten.at(-1)]).toEqual([null, 0, service.started.at(-1)?.id]);
  });

  it('are asked for by whoever writes in the product, for a video that is there', async () => {
    // One at a time: the first of several requests to end closes the server they share.
    const requests = [(who: Headers) => ask(who), (who: Headers) => generation('get', who), (who: Headers) => generation('delete', who)];
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) for (const request of requests) expect(w.problem(await request(outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    for (const nobody of [await w.customer(), w.service(w.serviceKeyA), {}]) for (const request of requests) await request(nobody).expect(401);
    for (const id of ['00000000-0000-7000-8000-00000000dead', 'nada']) expect(w.problem(await ask(editor, id).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
    await generation('post').send({ language: 'fr' }).expect(422);
    expect(await state()).toBeNull();
  });
});
