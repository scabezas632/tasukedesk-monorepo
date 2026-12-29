import { articleEditorsSchema, articleImageSchema, articleListSchema, MAX_ARTICLE_IMAGE_BYTES, articleSchema, articleVersionListSchema, knowledgeAuthorListSchema, knowledgeProductListSchema, knowledgeTopicListSchema, publishedArticleSchema } from '@tasuke/contracts';
import type { Article } from '@tasuke/contracts';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { GrantKnowledgeRole } from '../src/identity/application/grant-knowledge-role.js';
import { RevokeKnowledgeRole } from '../src/identity/application/revoke-knowledge-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { ChangeKnowledgeSettings } from '../src/knowledge/application/knowledge-settings.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { DeleteTopic } from '../src/products/application/delete-topic.js';
import { GetTopicUsages } from '../src/products/application/get-topic-usages.js';
import type { SweepUnusedArticleFiles } from '../src/knowledge/application/sweep-unused-article-files.js';
import { ARTICLE_FILE_SWEEPS } from '../src/knowledge/knowledge.tokens.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { UNKNOWN, admin, adminOf, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const TITLE = 'Canary article title';
const TEXT = 'Canary article **text**';

/** ADR-0170 §1, §9 through the real app: an article from its first draft to its versions, who does what, and what is left of it elsewhere. */
describe('the articles of Dojo through the app (ADR-0170 §1)', () => {
  const w = ticketingWorld();
  let author: Headers;
  let editor: Headers;
  let topicId = '';

  const somebody = async (displayName: string, role: 'AUTHOR' | 'EDITOR'): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName }));
    expectOk(await w.app.get(GrantKnowledgeRole).execute({ actor: admin, agentId, productId: w.productA, role }));
    return { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  };
  beforeEach(async () => {
    await Promise.all(['articles', 'article_versions', 'knowledge_settings', 'courses', 'article_editors', 'article_images', 'article_images.files', 'article_images.chunks'].map((name) => w.connection.collection(name).deleteMany({})));
    author = await somebody('Wanda Writer', 'AUTHOR');
    editor = await somebody('Edith Editor', 'EDITOR');
    topicId = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Acceso' })).topicId;
  });

  const content = (overrides: object = {}) => ({ title: TITLE, summary: 'Los pasos', text: TEXT, topicIds: [topicId], language: 'es', ...overrides });
  const create = (who: Headers, overrides: object = {}) => w.as(w.http.post('/v1/knowledge/articles'), who).send({ productId: w.productA, ...content(overrides) });
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/knowledge/articles/${id}`), who);
  const article = async (who: Headers, id: string): Promise<Article> => articleSchema.parse((await read(who, id).expect(200)).body);
  const act = (who: Headers, id: string, action: string, expectedVersion: number) => w.as(w.http.post(`/v1/knowledge/articles/${id}/${action}`), who).send({ expectedVersion });
  const save = (who: Headers, id: string, expectedVersion: number, overrides: object = {}) => w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), who).send({ ...content(overrides), expectedVersion });
  const created = async (overrides: object = {}): Promise<string> => ((await create(author, overrides).expect(201)).body as { id: string }).id;
  const list = async (who: Headers) => articleListSchema.parse((await w.as(w.http.get('/v1/knowledge/articles').query({ productId: w.productA }), who).expect(200)).body).items;

  it('says to whoever writes where the customers find what is published, and nothing to whoever only reads (ADR-0170 §1)', async () => {
    const id = await created();
    expect((await article(author, id)).places).toBeNull();
    await act(editor, id, 'publish', 1).expect(200);
    const settings = { actor: adminOf(w.productA), productId: w.productA };
    expectOk(await w.app.get(ChangeKnowledgeSettings).execute({ ...settings, changes: { suggestsArticles: true, academyUrl: 'https://obrapro.example/academia' } }));
    const course = (await w.as(w.http.post('/v1/knowledge/courses'), editor).send({ productId: w.productA, title: 'Primeros pasos', description: 'En orden.', articleIds: [id], certificate: false }).expect(201)).body as { id: string; version: number };
    await w.as(w.http.post(`/v1/knowledge/courses/${course.id}/publish`), editor).send({ expectedVersion: course.version }).expect(200);

    expect((await article(author, id)).places).toEqual({ widget: true, academy: true, courses: [{ id: course.id, title: 'Primeros pasos' }] });
    expect((await article(w.agent(w.ada), id)).places).toBeNull();
    expectOk(await w.app.get(ChangeKnowledgeSettings).execute({ ...settings, changes: { suggestsArticles: false, academyUrl: null } }));
  });

  it('goes from a draft to a published article with its versions, and its reader sees only what is published', async () => {
    const id = await created();
    await read(w.agent(w.ada), id).expect(404); // a reader of the product, by the role in Desk
    expect(await list(w.agent(w.ada))).toEqual([]);
    expect(w.problem(await act(author, id, 'publish', 1).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    expect((await act(editor, id, 'publish', 1).expect(200)).body).toEqual({ version: 2 });

    expect((await save(author, id, 2, { title: 'Otro título' }).expect(200)).body).toEqual({ version: 3 });
    expect(await article(author, id)).toMatchObject({ version: 3, status: 'PUBLISHED', draft: { title: 'Otro título' }, published: { number: 1, content: content() }, updatedBy: { displayName: 'Wanda Writer' } });
    expect(await article(w.agent(w.ada), id)).toMatchObject({ draft: null, published: { content: { title: TITLE } }, updatedBy: { displayName: 'Edith Editor' } });
    expect(await list(w.agent(w.ada))).toMatchObject([{ id, title: TITLE, hasDraft: false }]);
    expect(await list(author)).toMatchObject([{ id, title: 'Otro título', hasDraft: true }]);

    await act(editor, id, 'publish', 3).expect(200);
    const versions = articleVersionListSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions`), author).expect(200)).body).items;
    expect(versions).toMatchObject([{ number: 2, title: 'Otro título', publishedBy: { displayName: 'Edith Editor' } }, { number: 1, title: TITLE }]);
    const first = publishedArticleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/1`), author).expect(200)).body);
    expect(first).toMatchObject({ number: 1, content: content() });
    await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/9`), author).expect(404);
    await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/last`), author).expect(422);
    expect(w.problem(await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions`), w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');

    await act(editor, id, 'archive', 4).expect(200);
    await read(w.agent(w.ada), id).expect(404);
    await act(editor, id, 'restore', 5).expect(200);
    expect(await article(author, id)).toMatchObject({ status: 'DRAFT', published: null, draft: { title: 'Otro título' } });
  });

  it('tells a reader nothing when a draft is saved or discarded', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    const seen = async () => ({ article: await article(w.agent(w.ada), id), list: await list(w.agent(w.ada)) });
    const before = await seen();
    await save(author, id, 2, { title: 'Otro título' }).expect(200);
    expect(await seen()).toEqual(before);
    await act(author, id, 'discard-draft', 3).expect(200);
    expect(await seen()).toEqual(before);
    expect((await article(author, id)).version).toBe(4); // whoever writes names the real one in the next change
  });

  it('refuses to write over what somebody else saved, and says what is missing to publish', async () => {
    const id = await created({ summary: '', text: '', topicIds: [] });
    expect(w.problem(await act(editor, id, 'publish', 1).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' });
    await save(author, id, 1).expect(200);
    expect(w.problem(await save(editor, id, 1, { title: 'Encima' }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    expect((await article(author, id)).draft?.title).toBe(TITLE);
    expect(w.problem(await act(author, id, 'discard-draft', 2).expect(409)).code).toBe('ARTICLE_WITHOUT_CHANGES');
    expect(w.problem(await create(author, { topicIds: [UNKNOWN] }).expect(422)).code).toBe('INVALID_ARTICLE');
    await create(author, { status: 'PUBLISHED' }).expect(422);
  });

  it('has a text per language, each published on its own, and tells which one was left behind (ADR-0172 §1, §4)', async () => {
    const id = await created();
    const english = { title: 'Canary article in English', summary: 'The steps', text: 'Canary article **in English**' };
    const translation = `/v1/knowledge/articles/${id}/translations/en`;
    const translate = (who: Headers, expectedVersion: number, overrides: object = {}) => w.as(w.http.put(`${translation}/draft`), who).send({ ...english, ...overrides, expectedVersion });
    const actOn = (who: Headers, action: string, body: object) => w.as(w.http.post(`${translation}/${action}`), who).send(body);
    expect((await translate(author, 1).expect(200)).body).toEqual({ version: 2 });
    expect(w.problem(await actOn(editor, 'publish', { expectedVersion: 2, original: 1 }).expect(409)).code).toBe('ARTICLE_NOT_PUBLISHED'); // the original goes first
    await act(editor, id, 'publish', 2).expect(200);
    expect(w.problem(await actOn(author, 'publish', { expectedVersion: 3, original: 1 }).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    await actOn(editor, 'publish', { expectedVersion: 3, original: 1 }).expect(200);
    const reader = w.agent(w.ada);
    expect((await article(reader, id)).translations).toMatchObject([{ language: 'en', draft: null, published: { number: 2, content: { title: english.title } }, outdated: false }]);

    await save(author, id, 4, { title: 'Otro título' }).expect(200);
    await translate(author, 4, { title: 'Second title' }).expect(200); // both at once: neither writes over the other
    expect(await article(author, id)).toMatchObject({ version: 6, draft: { title: 'Otro título' }, translations: [{ draft: { title: 'Second title' } }] });
    await actOn(author, 'discard-draft', { expectedVersion: 6 }).expect(200);
    await act(editor, id, 'publish', 7).expect(200);
    expect(await list(author)).toMatchObject([{ id, translations: [{ language: 'en', hasDraft: false, published: true, outdated: true }] }]);
    expect(await list(reader)).toMatchObject([{ id, translations: [{ language: 'en', outdated: false }] }]); // it is for whoever writes
    await actOn(editor, 'confirm', { expectedVersion: 8, original: 3 }).expect(200);
    expect(await list(author)).toMatchObject([{ id, translations: [{ language: 'en', outdated: false }] }]);

    const versions = articleVersionListSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions`), author).expect(200)).body).items;
    expect(versions.map(({ number, language }) => [number, language])).toEqual([[3, 'es'], [2, 'en'], [1, 'es']]);
    await actOn(editor, 'withdraw', { expectedVersion: 9 }).expect(200);
    expect(await article(author, id)).toMatchObject({ status: 'PUBLISHED', translations: [{ draft: { title: english.title }, published: null }] });
    expect((await article(reader, id)).translations).toEqual([]);
    await w.as(w.http.put(`/v1/knowledge/articles/${id}/translations/pt/draft`), author).send({ ...english, expectedVersion: 10 }).expect(422);

    await w.dispatcher.drain();
    const kept = [await w.connection.collection('audit_entries').find({ eventType: /^knowledge\./ }).toArray(), await w.connection.collection('outbox').find({ type: /^knowledge\./ }).toArray()];
    expect(JSON.stringify(kept)).toContain('knowledge.article-translation-published');
    for (const secret of ['Canary article', 'The steps', 'Second title']) expect(JSON.stringify(kept)).not.toContain(secret);
  });

  it('is reviewed in time by who is in charge, who is nobody once they lose their role (ADR-0170 §3)', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    const authorsOf = (who: Headers) => w.as(w.http.get(`/v1/knowledge/products/${w.productA}/authors`), who);
    const people = knowledgeAuthorListSchema.parse((await authorsOf(editor).expect(200)).body).items;
    const [edith, wanda] = ['Edith Editor', 'Wanda Writer'].map((name) => people.find((person) => person.displayName === name));
    await authorsOf(author).expect(403);
    const { review } = await article(author, id);
    expect(review).toEqual({ owner: wanda, on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string, state: 'CURRENT' });
    expect((await article(w.agent(w.ada), id)).review).toBeNull();
    expect((await list(w.agent(w.ada)))[0]?.review).toBeNull();

    const change = (who: Headers, expectedVersion: number, body: object) => w.as(w.http.put(`/v1/knowledge/articles/${id}/review`), who).send({ expectedVersion, ownerId: edith?.agentId, reviewOn: review?.on, ...body });
    expect(w.problem(await change(author, 2, {}).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    expect(w.problem(await change(editor, 2, { ownerId: UNKNOWN }).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'ownerId', reason: 'INVALID' });
    expect(w.problem(await change(editor, 2, { reviewOn: '2001-01-01' }).expect(422))).toMatchObject({ field: 'reviewOn', reason: 'INVALID' });
    expect((await change(editor, 2, {}).expect(200)).body).toEqual({ version: 3 });
    expect((await list(author))[0]?.review).toEqual({ owner: edith, on: review?.on, state: 'CURRENT' });
    expect(w.problem(await act(author, id, 'renew', 3).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED'); // it is not in their charge now

    await w.connection.collection('articles').updateMany({}, { $set: { reviewOn: '2001-01-01' } });
    expect((await list(author))[0]?.review?.state).toBe('OVERDUE');
    expect(await article(w.agent(w.ada), id)).toMatchObject({ published: { content: { title: TITLE } } }); // it is read all the same
    expect((await act(editor, id, 'renew', 3).expect(200)).body).toEqual({ version: 4 });
    expect((await article(author, id)).review).toEqual({ owner: edith, on: review?.on, state: 'CURRENT' });

    expectOk(await w.app.get(RevokeKnowledgeRole).execute({ actor: admin, agentId: edith?.agentId ?? '', productId: w.productA }));
    expect((await article(author, id)).review?.owner).toBeNull();
    const draft = await created();
    expect(w.problem(await act(author, draft, 'renew', 1).expect(409)).code).toBe('ARTICLE_NOT_PUBLISHED');
  });

  it('is only for whoever has a role in Dojo or Desk: never a customer, an API key or an agent of another product', async () => {
    const id = await created();
    await read(await w.customer(), id).expect(401);
    await read(w.service(w.serviceKeyA), id).expect(401);
    await read(w.agent(w.bob), id).expect(404);
    for (const outsider of [w.agent(w.bob), w.agent(w.root)]) {
      expect(w.problem(await w.as(w.http.get('/v1/knowledge/articles').query({ productId: w.productA }), outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await w.as(w.http.get(`/v1/knowledge/products/${w.productA}/topics`), outsider).expect(403);
    }
    expect(w.problem(await create(w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    await read(author, 'not-an-id').expect(404);
    const topics = knowledgeTopicListSchema.parse((await w.as(w.http.get(`/v1/knowledge/products/${w.productA}/topics`), author).expect(200)).body);
    expect(topics.items).toMatchObject([{ id: topicId, productId: w.productA, name: 'Acceso', archived: false }]);
  });

  it('says who else is editing, until they leave', async () => {
    const id = await created();
    const editing = async (who: Headers) => articleEditorsSchema.parse((await w.as(w.http.put(`/v1/knowledge/articles/${id}/editing`), who).expect(200)).body).others.map((person) => person.displayName);
    expect(await editing(author)).toEqual([]);
    expect(await editing(editor)).toEqual(['Wanda Writer']);
    await w.as(w.http.delete(`/v1/knowledge/articles/${id}/editing`), author).expect(204);
    expect(await editing(editor)).toEqual([]);
    await w.as(w.http.put(`/v1/knowledge/articles/${id}/editing`), w.agent(w.ada)).expect(404);
  });

  it('loses a deleted topic and keeps being published, and neither the events nor the audit trail hold what it says', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    expect(expectOk(await w.app.get(GetTopicUsages).execute({ actor: adminOf(w.productA), topicId })).articles).toBe(1);
    expectOk(await w.app.get(DeleteTopic).execute({ actor: adminOf(w.productA), topicId }));
    expect(await article(author, id)).toMatchObject({ status: 'PUBLISHED', published: { content: { topicIds: [] } } });

    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: /^knowledge\./ }).toArray();
    expect(audited.map((entry) => entry['eventType'] as string).sort()).toEqual(['knowledge.article-created', 'knowledge.article-published', 'knowledge.article-updated']);
    const events = await w.connection.collection('outbox').find({ type: /^knowledge\./ }).toArray();
    for (const said of [JSON.stringify(audited), JSON.stringify(events)]) for (const secret of [TITLE, 'Canary article', 'Los pasos']) expect(said).not.toContain(secret);
  });

  it('refuses a write made over a translation that was discarded since (ADR-0172 §4)', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    const translation = `/v1/knowledge/articles/${id}/translations/en`;
    const write = (expectedVersion: number) => w.as(w.http.put(`${translation}/draft`), author).send({ title: 'Sign in', summary: 's', text: 't', expectedVersion });
    await write(2).expect(200);
    await w.as(w.http.post(`${translation}/discard-draft`), author).send({ expectedVersion: 3 }).expect(200);
    expect(w.problem(await write(3).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    await write(4).expect(200);
  });

  describe('its images (ADR-0170 §1)', () => {
    const picture = (width = 40, height = 20) => sharp({ create: { width, height, channels: 3, background: '#3355aa' } });
    const upload = (who: Headers, bytes: Buffer, productId = w.productA) => w.as(w.http.post(`/v1/knowledge/products/${productId}/images`), who).attach('file', bytes, 'Canary file name.png');
    const uploaded = async (): Promise<string> => articleImageSchema.parse((await upload(author, await picture().png().toBuffer()).expect(201)).body).id;
    const see = (who: Headers, id: string, productId = w.productA) => w.as(w.http.get(`/v1/knowledge/products/${productId}/images/${id}`), who);
    const served = (id: string) =>
      see(author, id).buffer().parse((response, done) => {
        const parts: Buffer[] = [];
        response.on('data', (part: Buffer) => parts.push(part));
        response.on('end', () => done(null, Buffer.concat(parts)));
      }).expect(200);
    const showing = (...ids: string[]) => ({ text: ids.map((id) => `![Foto](attachment:${id})`).join('\n\n') });

    it('keeps an upload as a light WebP without metadata, and serves it so that it is only ever an image', async () => {
      const photo = await picture(3000, 1000).withExif({ IFD0: { Copyright: 'Canary owner' } }).jpeg().toBuffer();
      const image = articleImageSchema.parse((await upload(author, photo).expect(201)).body);
      expect(image).toMatchObject({ width: 2000, height: 667 });
      const answer = await served(image.id);
      const kept = await sharp(answer.body as Buffer).metadata();
      expect([kept.format, kept.width, kept.height, kept.exif]).toEqual(['webp', 2000, 667, undefined]);
      expect(answer.headers).toMatchObject({
        'content-type': 'image/webp',
        'content-length': String((answer.body as Buffer).length),
        'x-content-type-options': 'nosniff',
        'content-disposition': 'inline',
        'content-security-policy': "default-src 'none'",
        'cache-control': 'private, max-age=31536000, immutable',
      });
    });

    it('keeps a GIF moving, as a WebP (ADR-0179 §9)', async () => {
      const frames = await Promise.all([picture().png().toBuffer(), picture().negate().png().toBuffer()]);
      const image = articleImageSchema.parse((await upload(author, await sharp(frames, { join: { animated: true } }).gif().toBuffer()).expect(201)).body);
      expect(image).toMatchObject({ width: 40, height: 20 });
      const kept = await sharp((await served(image.id)).body as Buffer, { animated: true }).metadata();
      expect([kept.format, kept.pages]).toEqual(['webp', 2]);
    });

    it('takes a PNG, a JPEG, a WebP or a GIF of at most 5 MB, from whoever writes in the product', async () => {
      const png = await picture().png().toBuffer();
      expect(w.problem(await upload(author, Buffer.concat([png, Buffer.alloc(MAX_ARTICLE_IMAGE_BYTES)])).expect(413)).code).toBe('ARTICLE_IMAGE_TOO_LARGE');
      for (const other of [FILES.pdf, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]) expect(w.problem(await upload(author, other).expect(415)).code).toBe('UNSUPPORTED_ARTICLE_IMAGE_TYPE');
      expect(w.problem(await upload(author, FILES.png).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE_IMAGE', field: 'file', reason: 'UNREADABLE' });
      await w.as(w.http.post(`/v1/knowledge/products/${w.productA}/images`), author).expect(422);
      await w.as(w.http.post(`/v1/knowledge/products/${w.productA}/images`), author).attach('file', png, 'a.png').attach('other', png, 'b.png').expect(400);

      for (const outsider of [w.agent(w.ada), w.agent(w.bob)]) expect(w.problem(await upload(outsider, png).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await upload(await w.customer(), png).expect(401);
      await upload(w.service(w.serviceKeyA), png).expect(401);
      expect(await w.connection.collection('article_images').countDocuments()).toBe(0);
    });

    it('shows a reader what is published now, and says the same of a draft\'s image, of one nobody names and of one that never existed', async () => {
      const [shown, drafted, unnamed] = [await uploaded(), await uploaded(), await uploaded()];
      const reader = w.agent(w.ada);
      const hidden = async (id: string) => {
        const { body, headers } = await see(reader, id).expect(404);
        expect(headers['cache-control'] ?? '').not.toContain('immutable');
        return Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([key]) => !['instance', 'traceId', 'correlationId', 'requestId'].includes(key)));
      };
      const id = await created(showing(shown));
      const never = await hidden(UNKNOWN);
      expect(never).toMatchObject({ code: 'ARTICLE_IMAGE_NOT_FOUND', status: 404 });
      expect(await hidden(shown)).toEqual(never);
      await act(editor, id, 'publish', 1).expect(200);
      await see(reader, shown).expect(200);

      await save(author, id, 2, showing(shown, drafted)).expect(200);
      for (const other of [drafted, unnamed, 'not-an-id']) expect(await hidden(other)).toEqual(never);
      for (const mine of [shown, drafted, unnamed]) await see(author, mine).expect(200);
      for (const outsider of [w.agent(w.bob), w.agent(w.root)]) await see(outsider, shown).expect(404);
      await see(await w.customer(), shown).expect(401);

      await act(editor, id, 'publish', 3).expect(200);
      await see(reader, drafted).expect(200);
      await act(editor, id, 'archive', 4).expect(200);
      expect(await hidden(shown)).toEqual(never);
    });

    it('takes in an article only the images of its product, and keeps from the sweep the ones it names', async () => {
      const [named, unnamed] = [await uploaded(), await uploaded()];
      const refused = { code: 'INVALID_ARTICLE', field: 'text', reason: 'IMAGE_NOT_FOUND' };
      expect(w.problem(await create(author, showing(named, UNKNOWN)).expect(422))).toMatchObject(refused);
      const id = await created(showing(named));
      expect(w.problem(await save(author, id, 1, showing(UNKNOWN)).expect(422))).toMatchObject(refused);
      expect((await article(author, id)).version).toBe(1);

      await w.connection.collection('article_images').updateMany({}, { $set: { usedAt: new Date(0) } });
      await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => w.app.get<{ image: SweepUnusedArticleFiles }>(ARTICLE_FILE_SWEEPS).image.execute(TEST_TENANT_ID));
      await see(author, named).expect(200);
      await see(author, unnamed).expect(404);
      expect(await w.connection.collection('article_images.files').countDocuments()).toBe(1);
    });

    it('is told in no event nor audit entry', async () => {
      const image = await uploaded();
      const id = await created(showing(image));
      await act(editor, id, 'publish', 1).expect(200);
      await w.dispatcher.drain();
      const said = JSON.stringify(await Promise.all(['outbox', 'audit_entries', 'article_images', 'article_images.files'].map((name) => w.connection.collection(name).find({}).toArray())));
      for (const secret of ['Canary file name', 'attachment:', 'Foto']) expect(said).not.toContain(secret);
    });
  });

  it('takes no video in an installation that keeps none, and says so (ADR-0170 §1)', async () => {
    expect(knowledgeProductListSchema.parse((await w.as(w.http.get('/v1/knowledge/products'), author).expect(200)).body)).toMatchObject({ items: [{ id: w.productA, access: 'AUTHOR' }], videos: false, captionGenerator: false });
    const start = (who: Headers) => w.as(w.http.post(`/v1/knowledge/products/${w.productA}/videos`), who).send({ duration: 60, versions: [{ quality: '480p', width: 854, height: 480, size: 1000 }] });
    expect(w.problem(await start(author).expect(409)).code).toBe('ARTICLE_VIDEOS_NOT_CONFIGURED');
    expect(w.problem(await start(w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    expect(w.problem(await create(author, { video: { id: UNKNOWN, coverId: null } }).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'video', reason: 'VIDEO_NOT_FOUND' });
    expect(w.problem(await create(author, { text: `![Video](video:${UNKNOWN})` }).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'text', reason: 'VIDEO_NOT_ALLOWED' });
  });

  it('writes no subtitles in an installation without a service, and says so (ADR-0179 §7)', async () => {
    const generate = (who: Headers) => w.as(w.http.post(`/v1/knowledge/products/${w.productA}/videos/${UNKNOWN}/caption-generation`), who).send({ language: 'es' });
    expect(w.problem(await generate(author).expect(409)).code).toBe('CAPTION_GENERATOR_NOT_CONFIGURED');
    expect(w.problem(await generate(w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
  });
});
