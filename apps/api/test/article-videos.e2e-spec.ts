import { articleCaptionsHeadSchema, articleCaptionsSchema, articleSavedSchema, articleSchema, articleVideoSchema, articleVideoStartedSchema, customerArticleSchema, knowledgeProductListSchema, publishedArticleSchema, temporaryAddressSchema } from '@tasuke/contracts';
import type { StartArticleVideoRequest } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SweepUnusedArticleFiles } from '../src/knowledge/application/sweep-unused-article-files.js';
import { ARTICLE_FILE_SWEEPS } from '../src/knowledge/knowledge.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import { academyWorld } from './support/academy-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { addVideo, follow, mp4, VIDEO, videoBucket } from './support/video-bucket.js';

/** ADR-0170 §1 through the real app and an S3-compatible server: a video from the browser of who writes to the one of a customer, without passing through the API. */
describe('the videos of the articles through the app (ADR-0170 §1)', () => {
  const bucket = videoBucket((): Date => w.clock.now());
  const { w, people, drafted, published, leavesNoTrace } = academyWorld({ articleVideos: bucket.config });
  let { editor, topicId } = people();
  beforeEach(() => {
    ({ editor, topicId } = people());
    bucket.server.reset();
  });

  const videos = (productId = w.productA): string => `/v1/knowledge/products/${productId}/videos`;
  const start = (who: Headers, body: object = VIDEO, productId = w.productA) => w.as(w.http.post(videos(productId)), who).send(body);
  const announced = async (): Promise<string> => articleVideoStartedSchema.parse((await start(editor).expect(201)).body).id;
  const upload = (who: Headers, id: string, quality = '480p', productId = w.productA) => w.as(w.http.post(`${videos(productId)}/${id}/uploads`), who).send({ quality });
  const complete = (who: Headers, id: string, productId = w.productA) => w.as(w.http.post(`${videos(productId)}/${id}/completion`), who);
  const watch = (who: Headers, id: string, productId = w.productA) => w.as(w.http.get(`${videos(productId)}/${id}`), who);
  const added = (change?: Partial<StartArticleVideoRequest>): Promise<string> => addVideo((path) => w.as(w.http.post(path), editor), w.productA, change);
  const showing = (id: string, coverId: string | null = null) => ({ video: { id, coverId } });

  it('goes straight to its store and is watched from there, by parts, by whoever reads the article', async () => {
    expect(knowledgeProductListSchema.parse((await w.as(w.http.get('/v1/knowledge/products'), editor).expect(200)).body).videos).toBe(true);
    const video = await added();
    expect(bucket.server.keys().sort()).toEqual(['480p', '720p'].map((quality) => `tasuke-videos/videos/${TEST_TENANT_ID}/article-videos/${video}/${quality}`));

    const id = await drafted(showing(video));
    const saved = async (change: object, expectedVersion: number) =>
      articleSavedSchema.parse((await w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), editor).send({ title: 'Uno', summary: 'Dos', text: 'Tres', topicIds: [topicId], language: 'es', ...change, expectedVersion }).expect(200)).body).version;
    const draftOf = async () => articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body).draft;
    expect(await saved({}, 1)).toBe(2); // without saying anything of it, it stays
    expect((await draftOf())?.video).toEqual({ id: video, coverId: null, duration: 90 });
    expect(await saved({ video: null }, 2)).toBe(3);
    expect(await draftOf()).toMatchObject({ video: null, videos: [] });
    await saved(showing(video), 3);
    const [reader, customer] = [w.agent(w.ada), await w.customer()];
    const ofCustomer = (articleId = id, videoId = video, who = customer) => w.as(w.http.get(`/v1/me/articles/${articleId}/videos/${videoId}`), who);
    expect(w.problem(await watch(reader, video).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND'); // a draft is not published yet
    await w.as(w.http.post(`/v1/knowledge/articles/${id}/publish`), editor).send({ expectedVersion: 4 }).expect(200);

    const shown = [{ id: video, duration: 90 }];
    expect(articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), reader).expect(200)).body).published?.content.videos).toEqual(shown);
    expect(publishedArticleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/1`), editor).expect(200)).body).content.videos).toEqual(shown);
    expect(customerArticleSchema.parse((await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200)).body)).toMatchObject({ video: { id: video, coverId: null, duration: 90 }, videos: shown });

    for (const asked of [() => watch(editor, video), () => watch(reader, video), () => ofCustomer()]) {
      const answer = await asked().expect(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      const { versions, ...rest } = articleVideoSchema.parse(answer.body);
      expect(rest).toEqual(shown[0]);
      expect(versions.map(({ quality, width, height, size }) => ({ quality, width, height, size }))).toEqual(VIDEO.versions);
      const [full, light] = versions;
      if (full === undefined || light === undefined) throw new Error('Two versions were sent');
      expect(new Date(full.address.expiresAt).getTime() - w.clock.now().getTime()).toBeLessThanOrEqual(60 * 60 * 1000);
      expect(await follow(full.address)).toEqual({ status: 200, bytes: mp4(96) });
      expect(await follow(light.address, { range: 'bytes=4-7' })).toEqual({ status: 206, bytes: mp4().slice(4, 8) });
    }

    const foreigner = await w.customer({}, w.productB, 'B');
    for (const [articleId, videoId, who] of [[id, UNKNOWN], [id, 'nada'], [UNKNOWN, video], ['nada', video], [id, video, foreigner]] as const) {
      expect(w.problem(await ofCustomer(articleId, videoId, who).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
    }
    for (const productId of [w.productA, w.productB]) expect(w.problem(await watch(w.agent(w.bob), video, productId).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
    await w.as(w.http.post(`/v1/knowledge/articles/${id}/archive`), editor).send({ expectedVersion: 5 }).expect(200);
    await ofCustomer().expect(404);
    await watch(reader, video).expect(404);
  });

  it('is watched by the customers only while what is published now shows it', async () => {
    const [before, now, later] = [await added(), await added(), await added()];
    const id = await published(showing(before));
    const article = `/v1/knowledge/articles/${id}`;
    const versionOf = ({ body }: { readonly body: unknown }): number => articleSavedSchema.parse(body).version;
    const draft = async (video: string, expectedVersion: number): Promise<number> =>
      versionOf(await w.as(w.http.put(`${article}/draft`), editor).send({ title: 'Uno', summary: 'Dos', text: 'Tres', topicIds: [topicId], language: 'es', ...showing(video), expectedVersion }).expect(200));
    const { version } = articleSchema.parse((await w.as(w.http.get(article), editor).expect(200)).body);
    const expectedVersion = await draft(now, version);
    await draft(later, versionOf(await w.as(w.http.post(`${article}/publish`), editor).send({ expectedVersion, changeMatters: false }).expect(200)));
    const customer = await w.customer();
    for (const [video, status] of [[before, 404], [now, 200], [later, 404]] as const) await w.as(w.http.get(`/v1/me/articles/${id}/videos/${video}`), customer).expect(status);
  });

  it('is taken by an article once every version arrived, whole and once', async () => {
    const video = await announced();
    const refused = { code: 'INVALID_ARTICLE', field: 'video', reason: 'VIDEO_NOT_FOUND' };
    const create = (id: string) => w.as(w.http.post('/v1/knowledge/articles'), editor).send({ productId: w.productA, title: 'Uno', summary: '', text: '', topicIds: [topicId], language: 'es', ...showing(id) });
    const [light, full] = [temporaryAddressSchema.parse((await upload(editor, video).expect(200)).body), temporaryAddressSchema.parse((await upload(editor, video, '720p').expect(200)).body)];
    expect((await follow(light, { body: mp4(65) })).status).toBe(403);
    expect((await follow(light, { body: mp4() })).status).toBe(200);
    expect(w.problem(await complete(editor, video).expect(409)).code).toBe('ARTICLE_VIDEO_INCOMPLETE');
    for (const id of [video, UNKNOWN]) expect(w.problem(await create(id).expect(422))).toMatchObject(refused);
    expect((await follow(full, { body: mp4(96) })).status).toBe(200);
    await complete(editor, video).expect(204);
    await complete(editor, video).expect(204);
    await create(video).expect(201);

    expect((await follow(full, { body: mp4(96) })).status).toBe(412); // the address is still good, and what customers watch stays as it was published
    expect(w.problem(await upload(editor, video).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
    expect(w.problem(await upload(editor, await announced(), '1080p').expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
  });

  it('is announced within the limits, by whoever writes in the product', async () => {
    for (const [change, field, reason] of [
      [{ duration: 1801 }, 'duration', 'TOO_LONG'],
      [{ versions: [{ ...VIDEO.versions[0], size: 2 * 1024 ** 3 + 1 }] }, 'versions', 'TOO_LARGE'],
      [{ versions: [{ ...VIDEO.versions[0], width: 4096 }] }, 'versions', 'INVALID'],
    ] as const) {
      expect(w.problem(await start(editor, { ...VIDEO, ...change }).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE_VIDEO', field, reason });
    }
    await start(editor, { ...VIDEO, name: 'Capacitación.mp4' }).expect(422);
    const video = await announced();
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) {
      for (const refused of [() => start(outsider), () => upload(outsider, video), () => complete(outsider, video)]) expect(w.problem(await refused().expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    }
    for (const nobody of [await w.customer(), w.service(w.serviceKeyA), {}]) {
      for (const refused of [() => start(nobody), () => upload(nobody, video), () => complete(nobody, video), () => watch(nobody, video)]) await refused().expect(401);
    }
    for (const agent of [editor, w.agent(w.ada)]) await w.as(w.http.get(`/v1/me/articles/${UNKNOWN}/videos/${video}`), agent).expect(401);
    expect(await w.count('article_videos')).toBe(1);
  });

  it('is watched with the subtitles of each language it is published in (ADR-0179 §5, §6)', async () => {
    const video = await added();
    const cues = [{ start: 0, end: 1500, text: 'Hola.' }, { start: 1500, end: 4000, text: 'Abre <b>tu perfil</b>\ny sigue.' }];
    const captioned = (who: Headers, body: object = { cues }, id = video) => w.as(w.http.post(`${videos()}/${id}/captions`), who).send(body);
    const reading = (who: Headers, id: string) => w.as(w.http.get(`${videos()}/${video}/captions/${id}`), who);
    const [spanish, english] = [articleCaptionsHeadSchema.parse((await captioned(editor).expect(201)).body), articleCaptionsHeadSchema.parse((await captioned(editor).expect(201)).body)];
    expect(spanish).toEqual({ id: spanish.id, videoId: video, lines: 2 });
    for (const [answer, code] of [
      [await captioned(w.agent(w.ada)).expect(403), 'ARTICLE_NOT_ALLOWED'],
      [await captioned(editor, { cues }, UNKNOWN).expect(404), 'ARTICLE_VIDEO_NOT_FOUND'],
      [await captioned(editor, { cues }, await announced()).expect(404), 'ARTICLE_VIDEO_NOT_FOUND'],
      [await captioned(editor, { cues: [{ start: 95_000, end: 96_000, text: 'Tarde' }] }).expect(422), 'INVALID_ARTICLE_CAPTIONS'],
    ] as const) expect(w.problem(answer).code).toBe(code);
    await captioned(editor, { cues, language: 'es' }).expect(422);

    const id = await published({ ...showing(video), captions: spanish.id });
    const translation = `/v1/knowledge/articles/${id}/translations/en`;
    const words = { title: 'One', summary: 'Two', text: 'Three' };
    const { version } = articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body);
    const refused = await w.as(w.http.put(`${translation}/draft`), editor).send({ ...words, captions: UNKNOWN, expectedVersion: version }).expect(422);
    expect(w.problem(refused)).toMatchObject({ code: 'INVALID_ARTICLE', field: 'captions', reason: 'CAPTIONS_NOT_FOUND' });
    const saved = articleSavedSchema.parse((await w.as(w.http.put(`${translation}/draft`), editor).send({ ...words, captions: english.id, expectedVersion: version }).expect(200)).body);
    expect(articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body)).toMatchObject({ published: { content: { captions: spanish } }, translations: [{ language: 'en', draft: { captions: english } }] });

    const [customer, foreigner] = [await w.customer(), await w.customer({}, w.productB, 'B')];
    const offered = async () => customerArticleSchema.parse((await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200)).body).video?.captions;
    const ofCustomer = (captionsId: string, who = customer) => w.as(w.http.get(`/v1/me/articles/${id}/captions/${captionsId}`), who);
    expect(await offered()).toEqual([{ language: 'es', id: spanish.id }]);
    expect(w.problem(await ofCustomer(english.id).expect(404)).code).toBe('ARTICLE_CAPTIONS_NOT_FOUND');
    expect(w.problem(await reading(w.agent(w.ada), english.id).expect(404)).code).toBe('ARTICLE_CAPTIONS_NOT_FOUND');
    await w.as(w.http.post(`${translation}/publish`), editor).send({ expectedVersion: saved.version, original: 1 }).expect(200);
    expect(await offered()).toEqual([{ language: 'es', id: spanish.id }, { language: 'en', id: english.id }]);
    for (const captionsId of [spanish.id, english.id]) {
      expect(articleCaptionsSchema.parse((await ofCustomer(captionsId).expect(200)).body)).toEqual({ cues });
      expect(articleCaptionsSchema.parse((await reading(w.agent(w.ada), captionsId).expect(200)).body)).toEqual({ cues });
      await ofCustomer(captionsId, foreigner).expect(404);
    }

    const unnamed = articleCaptionsHeadSchema.parse((await captioned(editor).expect(201)).body);
    await w.connection.collection('article_captions').updateMany({}, { $set: { usedAt: new Date(0) } });
    await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => w.app.get<{ captions: SweepUnusedArticleFiles }>(ARTICLE_FILE_SWEEPS).captions.execute(TEST_TENANT_ID));
    await reading(editor, unnamed.id).expect(404);
    expect(await w.count('article_captions')).toBe(2);
  });

  it('is heard in the language of a translation, once its sound was sent for that picture (ADR-0179 §6)', async () => {
    const picture = await added();
    expect(w.problem(await start(editor, { ...VIDEO, pictureOf: UNKNOWN }).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
    expect(w.problem(await start(editor, { ...VIDEO, duration: VIDEO.duration + 1, pictureOf: picture }).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE_VIDEO', field: 'duration' });
    const audio = await added({ pictureOf: picture });
    const id = await published(showing(picture));
    const translation = `/v1/knowledge/articles/${id}/translations/en`;
    const draft = async (named: string) => {
      const { version } = articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body);
      return w.as(w.http.put(`${translation}/draft`), editor).send({ title: 'One', summary: 'Two', text: 'Three', audio: named, expectedVersion: version });
    };
    expect(w.problem(await draft(UNKNOWN))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'audio', reason: 'AUDIO_NOT_FOUND' });
    const { version } = articleSavedSchema.parse((await draft(audio)).body);
    expect(articleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}`), editor).expect(200)).body)).toMatchObject({ published: { content: { audio: null } }, translations: [{ draft: { audio: { id: audio, videoId: picture } } }] });

    const customer = await w.customer();
    const offered = async () => customerArticleSchema.parse((await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200)).body).video?.audios;
    const heard = () => w.as(w.http.get(`/v1/me/articles/${id}/videos/${audio}`), customer);
    expect(await offered()).toEqual([]);
    await heard().expect(404);
    await w.as(w.http.post(`${translation}/publish`), editor).send({ expectedVersion: version, original: 1 }).expect(200);
    expect(await offered()).toEqual([{ language: 'en', id: audio }]);
    expect(articleVideoSchema.parse((await heard().expect(200)).body)).toMatchObject({ id: audio, versions: [{ quality: '720p' }, { quality: '480p' }] });
  });

  it('is deleted when no article names it, with everything that was sent', async () => {
    const [named, unnamed, half] = [await added(), await added(), await announced()];
    await follow(temporaryAddressSchema.parse((await upload(editor, half).expect(200)).body), { body: mp4() });
    await drafted(showing(named));
    await w.connection.collection('article_videos').updateMany({}, { $set: { usedAt: new Date(0) } });
    await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => w.app.get<{ video: SweepUnusedArticleFiles }>(ARTICLE_FILE_SWEEPS).video.execute(TEST_TENANT_ID));
    expect(bucket.server.keys().every((key) => key.includes(named))).toBe(true);
    expect(bucket.server.keys()).toHaveLength(2);
    await watch(editor, named).expect(200);
    for (const gone of [unnamed, half]) expect(w.problem(await complete(editor, gone).expect(404)).code).toBe('ARTICLE_VIDEO_NOT_FOUND');
  });

  it('leaves its addresses in no database, log, event nor audit entry', async () => {
    const video = await added();
    const id = await published(showing(video));
    await leavesNoTrace('X-Amz-', async () => {
      await upload(editor, await announced()).expect(200);
      await watch(w.agent(w.ada), video).expect(200);
      await w.as(w.http.get(`/v1/me/articles/${id}/videos/${video}`), await w.customer()).expect(200);
      await w.dispatcher.drain();
    });
    const said = JSON.stringify(await Promise.all(['outbox', 'audit_entries', 'article_videos'].map((name) => w.connection.collection(name).find({}).toArray())));
    for (const secret of ['X-Amz-', 'tasuke-videos']) expect(said).not.toContain(secret);
  });
});
