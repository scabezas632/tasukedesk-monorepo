import { articleImageSchema, articleSuggestionListSchema, customerArticleSchema, customerFormSchema, knowledgeSettingsSchema } from '@tasuke/contracts';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantKnowledgeRole } from '../src/identity/application/grant-knowledge-role.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { UNKNOWN, admin, adminOf, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** What a customer writes and has not sent. */
const CANARY = 'canarywordunsent';

/** ADR-0170 §2, §4 through the real app: what the widget of a customer gets of the academy, from the setting of the product to the article and its images. */
describe('the articles suggested in the widget (ADR-0170 §4)', () => {
  const w = ticketingWorld();
  const logs = captureLogs();
  let editor: Headers;
  let boss: Headers;
  let topicId = '';

  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  beforeEach(async () => {
    await Promise.all(['articles', 'article_versions', 'article_images', 'article_images.files', 'article_images.chunks', 'knowledge_settings'].map((name) => w.connection.collection(name).deleteMany({})));
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Edith Editor' }));
    expectOk(await w.app.get(GrantKnowledgeRole).execute({ actor: admin, agentId, productId: w.productA, role: 'EDITOR' }));
    editor = await tokenOf(agentId);
    const { agentId: bossId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Boss Admin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: bossId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    boss = await tokenOf(bossId);
    topicId = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Acceso' })).topicId;
  });
  afterEach(() => void vi.restoreAllMocks());

  const settings = (who: Headers, method: 'get' | 'put' = 'get') => w.as(w.http[method](`/v1/knowledge/products/${w.productA}/settings`), who);
  const turn = (on: boolean) => settings(boss, 'put').send({ suggestsArticles: on }).expect(204);
  const drafted = async (overrides: object = {}): Promise<string> =>
    ((await w.as(w.http.post('/v1/knowledge/articles'), editor).send({ productId: w.productA, title: 'Cambiar la clave', summary: 'Los pasos', text: 'Abre **tu perfil**', topicIds: [topicId], language: 'es', ...overrides }).expect(201)).body as { id: string }).id;
  const published = async (overrides: object = {}): Promise<string> => {
    const id = await drafted(overrides);
    await w.as(w.http.post(`/v1/knowledge/articles/${id}/publish`), editor).send({ expectedVersion: 1 }).expect(200);
    return id;
  };
  const suggest = (who: Headers, body: object) => w.as(w.http.post('/v1/me/article-suggestions'), who).send(body);
  const suggested = async (who: Headers, body: object) => articleSuggestionListSchema.parse((await suggest(who, body).expect(200)).body).items.map((item) => item.id);
  const form = async (who: Headers, query = {}) => customerFormSchema.parse((await w.as(w.http.get('/v1/me/form').query(query), who).expect(200)).body);

  it('offers nothing until who administers the product turns it on', async () => {
    const id = await published();
    const customer = await w.customer();
    for (const other of [editor, w.agent(w.ada), w.agent(w.bob)]) {
      expect(w.problem(await settings(other).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await settings(other, 'put').send({ suggestsArticles: true }).expect(403);
    }
    await settings(customer).expect(401);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toEqual({ suggestsArticles: false });
    expect((await form(customer)).suggestsArticles).toBe(false);
    expect(await suggested(customer, { topicId })).toEqual([]);
    expect(w.problem(await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(404)).code).toBe('ARTICLE_NOT_FOUND');

    await turn(true);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toEqual({ suggestsArticles: true });
    expect((await form(customer)).suggestsArticles).toBe(true);
    expect((await suggest(customer, { topicId }).expect(200)).body).toEqual({ items: [{ id, title: 'Cambiar la clave', summary: 'Los pasos', language: 'es' }] });

    await turn(false);
    expect(await suggested(customer, { topicId })).toEqual([]);
    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.settings-changed' }).toArray();
    expect(audited).toHaveLength(2);
  });

  it('refines them with what the customer writes, which reaches neither the database nor the log', async () => {
    await turn(true);
    const [other, exact] = [await published({ title: 'Invitar a alguien' }), await published({ title: `Sobre ${CANARY}`, topicIds: [topicId] })];
    const customer = await w.customer();
    const db = w.connection.db;
    if (db === undefined) throw new Error('Not connected');
    await db.command({ profile: 2 });
    logs.start();
    logs.expectLive();
    try {
      expect(await suggested(customer, { topicId, text: `No encuentro ${CANARY}` })).toEqual([exact, other]);
      await suggest(customer, { topicId, text: CANARY.repeat(400) }).expect(422);
      await suggest(customer, { topicId: CANARY, text: CANARY }).expect(422);
    } finally {
      await db.command({ profile: 0 });
    }
    const asked = await db.collection('system.profile').find({}).toArray();
    expect(asked.some((entry) => String(entry['ns']).endsWith('.articles'))).toBe(true);
    expect(JSON.stringify(asked.map((entry) => entry['command'] as unknown))).not.toContain(CANARY);
    for (const line of logs.lines) expect(line).not.toContain(CANARY);
    for (const { name } of await db.listCollections().toArray()) {
      if (name.startsWith('system.') || name.startsWith('article')) continue; // the article itself says the word
      expect(JSON.stringify(await db.collection(name).find({}).toArray()), name).not.toContain(CANARY);
    }
  });

  it('opens an article with what is published, and the images it shows', async () => {
    await turn(true);
    const upload = async () => articleImageSchema.parse((await w.as(w.http.post(`/v1/knowledge/products/${w.productA}/images`), editor).attach('file', await sharp({ create: { width: 40, height: 20, channels: 3, background: '#3355aa' } }).png().toBuffer(), 'a.png').expect(201)).body).id;
    const [shown, pending] = [await upload(), await upload()];
    const id = await published({ text: `Mira:\n\n![Pantalla](attachment:${shown})` });
    await w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), editor).send({ title: 'Sin publicar', summary: 's', text: `![Otra](attachment:${pending})`, topicIds: [topicId], language: 'es', expectedVersion: 2 }).expect(200);
    const customer = await w.customer();
    const { body } = await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200);
    expect(customerArticleSchema.strict().parse(body)).toEqual({ id, title: 'Cambiar la clave', summary: 'Los pasos', text: `Mira:\n\n![Pantalla](attachment:${shown})`, language: 'es' });

    const image = await w.as(w.http.get(`/v1/me/article-images/${shown}`), customer).expect(200);
    expect(image.headers).toMatchObject({ 'content-type': 'image/webp', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'", 'cache-control': 'private, max-age=31536000, immutable' });
    for (const hidden of [pending, UNKNOWN, 'nada']) expect(w.problem(await w.as(w.http.get(`/v1/me/article-images/${hidden}`), customer).expect(404)).code).toBe('ARTICLE_IMAGE_NOT_FOUND');
  });

  it('is only for customers, each of their own product', async () => {
    await turn(true);
    const id = await published();
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await suggest(who, { topicId }).expect(401);
      await w.as(w.http.get(`/v1/me/articles/${id}`), who).expect(401);
    }
    const foreigner = await w.customer({}, w.productB, 'B');
    expect(await suggested(foreigner, { topicId, text: 'cambiar la clave' })).toEqual([]);
    await w.as(w.http.get(`/v1/me/articles/${id}`), foreigner).expect(404);
  });

  it('works in the widget of a group, through the alias the customer chose', async () => {
    await turn(true);
    const group = await w.group();
    const { aliasId, topicId: aliasTopic } = await w.groupAlias(group, w.productA, 'Mi cuenta');
    const id = await published({ topicIds: [aliasTopic] });
    const customer = await w.groupCustomer(group);
    expect((await form(customer, { aliasId })).suggestsArticles).toBe(true);
    expect(await suggested(customer, { aliasId })).toEqual([id]);
    expect(await suggested(customer, { topicId: aliasTopic })).toEqual([]);
    await w.as(w.http.get(`/v1/me/articles/${id}`).query({ aliasId }), customer).expect(200);
    await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(404);
  });
});
