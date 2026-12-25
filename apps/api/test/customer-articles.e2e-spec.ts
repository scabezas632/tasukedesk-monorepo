import { articleImageSchema, articleIndicatorsSchema, articleSuggestionListSchema, contactListSchema, customerArticleSchema, customerFormSchema, knowledgeSettingsSchema, readerDataListSchema, ticketArticleReadingListSchema } from '@tasuke/contracts';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantKnowledgeRole } from '../src/identity/application/grant-knowledge-role.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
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
    await Promise.all(['articles', 'article_versions', 'article_images', 'article_images.files', 'article_images.chunks', 'article_readings', 'article_showings', 'knowledge_settings'].map((name) => w.connection.collection(name).deleteMany({})));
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

  describe('what a customer read (ADR-0170 §4, §10)', () => {
    const reading = (who: Headers, articleId: string, body: object = {}) => w.as(w.http.put(`/v1/me/articles/${articleId}/reading`), who).send(body);
    const ofTicket = async (who: Headers, ticketId: string) => ticketArticleReadingListSchema.parse((await w.as(w.http.get(`/v1/knowledge/tickets/${ticketId}/readings`), who).expect(200)).body).items;
    const kept = async (who: Headers, contactId: string) => readerDataListSchema.parse((await w.as(w.http.get(`/v1/knowledge/readers/${contactId}`), who).expect(200)).body).items;
    const erase = (who: Headers, contactId: string, productId = w.productA) => w.as(w.http.delete(`/v1/knowledge/products/${productId}/readers/${contactId}`), who);
    /** Opens a ticket as the customer, lets the academy hear of it, and answers its id and the contact's. */
    const opens = async (who: Headers): Promise<{ ticketId: string; contactId: string }> => {
      const ticketId = ((await w.as(w.http.post('/v1/tickets'), who).send({ topicId, body: 'Sigo sin entrar' }).expect(201)).body as { id: string }).id;
      await w.dispatcher.drain();
      return { ticketId, contactId: fromBinary((await w.stored(ticketId))?.['contactId'] as never) };
    };

    it('is next to the ticket they open, for whoever reads the ticket, and never for a role in Dojo alone', async () => {
      await turn(true);
      const [keys, invite, unread] = [await published(), await published({ title: 'Invitar a alguien' }), await published({ title: 'Sin leer' })];
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      await reading(customer, keys).expect(204);
      await reading(customer, keys, { resolved: false }).expect(204);
      await reading(customer, invite).expect(204);
      await reading(other, unread, { resolved: true }).expect(204);
      const { ticketId } = await opens(customer);

      expect((await ofTicket(w.agent(w.ada), ticketId)).map(({ articleId, title, resolved, published: still }) => ({ articleId, title, resolved, published: still })).sort((a, b) => a.title.localeCompare(b.title))).toEqual([
        { articleId: keys, title: 'Cambiar la clave', resolved: false, published: true },
        { articleId: invite, title: 'Invitar a alguien', resolved: null, published: true },
      ]);
      for (const outsider of [editor, w.agent(w.bob)]) expect(await ofTicket(outsider, ticketId)).toEqual([]);
      expect(await ofTicket(w.agent(w.ada), UNKNOWN)).toEqual([]);
      await w.as(w.http.get(`/v1/knowledge/tickets/${ticketId}/readings`), customer).expect(401);
    });

    it('is kept only while the product offers its articles, and only of what they could read', async () => {
      const [id, draft] = [await published(), await drafted()];
      const customer = await w.customer();
      expect(w.problem(await reading(customer, id).expect(404)).code).toBe('ARTICLE_NOT_FOUND');
      await turn(true);
      for (const hidden of [draft, UNKNOWN, 'nada']) await reading(customer, hidden).expect(404);
      await reading(customer, id, { resolved: 'sí' }).expect(422);
      await reading(customer, id, { text: CANARY }).expect(422);
      for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) await reading(who, id).expect(401);
      expect(await w.count('article_readings')).toBe(0);
    });

    it('is no event, and the administrator of the product erases all of it', async () => {
      await turn(true);
      const id = await published();
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      for (const who of [customer, other]) await reading(who, id).expect(204);
      const { ticketId, contactId } = await opens(customer);
      expect(await w.connection.collection('outbox').countDocuments({ type: /reading|read/ })).toBe(0);

      expect(await kept(boss, contactId)).toEqual([{ productId: w.productA, readings: 1 }]);
      for (const outsider of [editor, w.agent(w.ada)]) {
        expect(await kept(outsider, contactId)).toEqual([]);
        expect(w.problem(await erase(outsider, contactId).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      }
      await erase(boss, contactId, w.productB).expect(403);
      expect(await kept(boss, contactId)).toHaveLength(1);

      await erase(boss, contactId).expect(204);
      await erase(boss, contactId).expect(204);
      expect(await kept(boss, contactId)).toEqual([]);
      expect(await ofTicket(w.agent(w.ada), ticketId)).toEqual([]);
      expect(await w.count('article_readings')).toBe(1); // the other customer's
      await w.dispatcher.drain();
      const audited = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.reader-erased' }).toArray();
      expect(audited).toHaveLength(1);
    });

    it('puts who read it in the contacts of the product, where it is erased, also through a group and without a ticket', async () => {
      const contacts = async (who: Headers) => contactListSchema.parse((await w.as(w.http.get('/v1/contacts'), who).expect(200)).body).items;
      await turn(true);
      const group = await w.group();
      const { aliasId } = await w.groupAlias(group, w.productA, 'Mi cuenta');
      const id = await published();
      const customer = await w.groupCustomer(group, { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' });
      await reading(customer, UNKNOWN, { aliasId }).expect(404);
      expect(await contacts(boss)).toEqual([]);

      await reading(customer, id, { aliasId }).expect(204);
      await reading(customer, id, { aliasId, resolved: true }).expect(204);
      const [reader, ...others] = await contacts(boss);
      expect(others).toEqual([]);
      expect(reader).toMatchObject({ displayName: 'Gina Grupo' });
      const contactId = reader?.id ?? '';
      expect(reader).not.toHaveProperty('email'); // only the help desk reads it (ADR-0057 §3)
      expect(await contacts(w.agent(w.ada))).toMatchObject([{ id: contactId, email: 'gina@example.test' }]);
      for (const outsider of [editor, w.agent(w.bob)]) expect(await contacts(outsider)).toEqual([]);
      expect(await w.connection.collection('outbox').countDocuments({ type: /reading|read/ })).toBe(0);
      // To link them to a company still takes a token or a ticket of the product (ADR-0032).
      expect(w.problem(await w.as(w.http.put(`/v1/products/${w.productA}/contacts/${contactId}/company`), boss).send({ companyId: null }).expect(404)).code).toBe('CONTACT_NOT_FOUND');

      expect(await kept(boss, contactId)).toEqual([{ productId: w.productA, readings: 1 }]);
      await erase(boss, contactId).expect(204);
      expect(await kept(boss, contactId)).toEqual([]);
      expect((await contacts(boss)).map((contact) => contact.id)).toEqual([contactId]); // what they read is gone, the contact is not
    });

    it('is all that ties them to the product: they go when it is deleted, and are a contact again when they come back through the group', async () => {
      await turn(true);
      const group = await w.group();
      const { aliasId } = await w.groupAlias(group, w.productA, 'Mi cuenta');
      const other = await w.groupAlias(group, w.productB, 'Mi otra cuenta');
      const claims = { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' };
      await reading(await w.groupCustomer(group, claims), await published(), { aliasId }).expect(204);

      expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true })); // who may delete a product (ADR-0115)
      const root = w.agent(w.root);
      await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), root).expect(204);
      expect((await w.as(w.http.get(`/v1/products/${w.productA}/usages`), root).expect(200)).body).toMatchObject({ toDelete: { contacts: 1 } });
      await w.as(w.http.delete(`/v1/products/${w.productA}`), root).expect(204);
      expect([await w.count('contacts'), await w.count('article_readings')]).toEqual([0, 0]);

      await w.as(w.http.get('/v1/me/form').query({ aliasId: other.aliasId }), await w.groupCustomer(group, claims)).expect(200);
      expect(await w.count('contacts', { 'pii.email': claims.email, knownInProductIds: [] })).toBe(1);
    });
  });

  describe('the indicators (ADR-0170 §4)', () => {
    const shown = (who: Headers, body: object) => w.as(w.http.post('/v1/me/article-suggestions/shown'), who).send(body);
    const hours = (count: number): string => new Date(w.clock.now().getTime() + count * 60 * 60 * 1000).toISOString();
    const indicators = (who: Headers, { productId = w.productA, from = hours(-24), to = hours(24) } = {}) => w.as(w.http.get(`/v1/knowledge/products/${productId}/indicators`).query({ from, to }), who);
    const counted = async (query = {}) => articleIndicatorsSchema.parse((await indicators(editor, query).expect(200)).body);

    it('tells who publishes what was shown, opened and answered, and the tickets after it', async () => {
      await turn(true);
      const [keys, invite] = [await published(), await published({ title: 'Invitar a alguien' })];
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      await shown(customer, { articleIds: [keys, invite] }).expect(204);
      await shown(other, { articleIds: [keys] }).expect(204);
      await w.as(w.http.put(`/v1/me/articles/${keys}/reading`), customer).send({ resolved: false }).expect(204);
      await w.as(w.http.put(`/v1/me/articles/${keys}/reading`), other).send({ resolved: true }).expect(204);
      await w.as(w.http.post('/v1/tickets'), customer).send({ topicId, body: 'Sigo sin entrar' }).expect(201);
      await w.dispatcher.drain();

      expect(await counted()).toEqual({
        suggestsArticles: true,
        totals: { shown: 3, opened: 2, resolved: 1, unresolved: 1, tickets: 1 },
        items: [
          { articleId: keys, title: 'Cambiar la clave', published: true, topicIds: [topicId], shown: 2, opened: 2, resolved: 1, unresolved: 1, tickets: 1 },
          { articleId: invite, title: 'Invitar a alguien', published: true, topicIds: [topicId], shown: 1, opened: 0, resolved: 0, unresolved: 0, tickets: 0 },
        ],
      });
      expect((await counted({ from: hours(-72), to: hours(-48) })).totals).toEqual({ shown: 0, opened: 0, resolved: 0, unresolved: 0, tickets: 0 });
      await indicators(boss).expect(200);
      for (const outsider of [w.agent(w.ada), w.agent(w.bob)]) expect(w.problem(await indicators(outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await indicators(editor, { productId: w.productB }).expect(403);
      await indicators(customer).expect(401);
      await indicators(editor, { from: hours(24), to: hours(-24) }).expect(422);
      await indicators(editor, { from: hours(-24 * 400) }).expect(422);
    });

    it('counts what was shown without saying to whom, and only what could be shown', async () => {
      const [id, draft] = [await published(), await drafted()];
      const customer = await w.customer();
      await shown(customer, { articleIds: [id] }).expect(204);
      expect(await w.count('article_showings')).toBe(0); // the product does not offer its articles
      await turn(true);
      await shown(customer, { articleIds: [draft, UNKNOWN] }).expect(204);
      expect(await w.count('article_showings')).toBe(0);
      await shown(customer, { articleIds: [id] }).expect(204);
      const [row] = await w.connection.collection('article_showings').find({}).toArray();
      expect(Object.keys(row ?? {}).sort()).toEqual(['_id', 'articleId', 'hour', 'productId', 'shown', 'tenantId']);
      for (const refused of [{}, { articleIds: [] }, { articleIds: ['nada'] }, { articleIds: [id, draft, UNKNOWN, w.productA] }, { articleIds: [id], text: CANARY }]) await shown(customer, refused).expect(422);
      for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) await shown(who, { articleIds: [id] }).expect(401);
    });
  });
});
