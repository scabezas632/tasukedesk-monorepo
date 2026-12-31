import { articleImageSchema, articleIndicatorsSchema, contactArticleReadingListSchema, contactListSchema, customerArticleSchema, customerFormSchema, knowledgeSettingsSchema, offeredArticleListSchema, readerDataListSchema, ticketArticleReadingListSchema } from '@tasuke/contracts';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantKnowledgeRole } from '../src/identity/application/grant-knowledge-role.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { academyWorld } from './support/academy-world.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { UNKNOWN, admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** What a customer writes and has not sent. */
const CANARY = 'canarywordunsent';

/** ADR-0170 §2, §4 through the real app: what the widget of a customer gets of the academy, from the setting of the product to the article and its images. */
describe('the articles suggested in the widget (ADR-0170 §4)', () => {
  const { w, people, settings, turn, drafted, published, leavesNoTrace } = academyWorld();
  let { editor, boss, topicId } = people();
  beforeEach(() => void ({ editor, boss, topicId } = people()));

  const suggest = (who: Headers, body: object) => w.as(w.http.post('/v1/me/article-suggestions'), who).send(body);
  const suggested = async (who: Headers, body: object) => offeredArticleListSchema.parse((await suggest(who, body).expect(200)).body).items.map((item) => item.id);
  const form = async (who: Headers, query = {}) => customerFormSchema.parse((await w.as(w.http.get('/v1/me/form').query(query), who).expect(200)).body);

  it('offers nothing until who administers the product turns it on', async () => {
    const id = await published();
    const customer = await w.customer();
    for (const other of [editor, w.agent(w.ada), w.agent(w.bob)]) {
      expect(w.problem(await settings(other).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await settings(other, 'patch').send({ suggestsArticles: true }).expect(403);
    }
    await settings(customer).expect(401);
    const none = {
      suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false,
      certificate: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null },
      certificateBrand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' },
      certificateAddress: { url: 'http://localhost:3000', forCustomers: false },
      portal: null,
    };
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toEqual(none);
    expect((await form(customer)).suggestsArticles).toBe(false);
    expect(await suggested(customer, { topicId })).toEqual([]);
    await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200); // what is published is read all the same, from the academy

    await turn(true);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toEqual({ ...none, suggestsArticles: true });
    expect((await form(customer)).suggestsArticles).toBe(true);
    expect((await suggest(customer, { topicId }).expect(200)).body).toEqual({ items: [{ id, title: 'Cambiar la clave', summary: 'Los pasos', language: 'es' }] });

    await turn(false);
    expect(await suggested(customer, { topicId })).toEqual([]);
    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.settings-changed' }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(audited.map((entry) => entry['facts'] as unknown)).toEqual([true, false].map((suggestsArticles) => ({ productId: w.productA, keys: ['suggestsArticles'], suggestsArticles, sharesCertificates: false, showsCompanyProgress: false })));
  });

  it('refines them with what the customer writes, which reaches neither the database nor the log', async () => {
    await turn(true);
    const [other, exact] = [await published({ title: 'Invitar a alguien' }), await published({ title: `Sobre ${CANARY}`, topicIds: [topicId] })];
    const customer = await w.customer();
    await leavesNoTrace(CANARY, async () => {
      expect(await suggested(customer, { topicId, text: `No encuentro ${CANARY}` })).toEqual([exact, other]);
      await suggest(customer, { topicId, text: CANARY.repeat(400) }).expect(422);
      await suggest(customer, { topicId: CANARY, text: CANARY }).expect(422);
    });
  });

  it('opens it whatever else the address carries, as before there were languages (ADR-0172 §9)', async () => {
    const id = await published();
    const customer = await w.customer();
    for (const query of ['?_=1', '?_=1&language=en']) await w.as(w.http.get(`/v1/me/articles/${id}${query}`), customer).expect(200);
    await w.as(w.http.get(`/v1/me/articles/${id}?language=xx`), customer).expect(422);
  });

  it('opens an article with what is published, and the images it shows', async () => {
    const upload = async () => articleImageSchema.parse((await w.as(w.http.post(`/v1/knowledge/products/${w.productA}/images`), editor).attach('file', await sharp({ create: { width: 40, height: 20, channels: 3, background: '#3355aa' } }).png().toBuffer(), 'a.png').expect(201)).body).id;
    const [shown, pending] = [await upload(), await upload()];
    const screen = { name: 'Perfil', url: 'https://app.example.test/profile' };
    const id = await published({ text: `Mira:\n\n![Pantalla](attachment:${shown})`, screen });
    await w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), editor).send({ title: 'Sin publicar', summary: 's', text: `![Otra](attachment:${pending})`, topicIds: [topicId], language: 'es', expectedVersion: 2 }).expect(200);
    const customer = await w.customer();
    const { body } = await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200);
    expect(customerArticleSchema.strict().parse(body)).toEqual({ id, title: 'Cambiar la clave', summary: 'Los pasos', text: `Mira:\n\n![Pantalla](attachment:${shown})`, language: 'es', languages: ['es'], number: 1, minutes: 1, completion: null, exam: null, givesCertificate: false, screen, video: null, videos: [], section: { id: topicId, label: 'Acceso' } });

    const imageOf = (articleId: string, imageId: string) => w.as(w.http.get(`/v1/me/articles/${articleId}/images/${imageId}`), customer);
    const image = await imageOf(id, shown).expect(200);
    expect(image.headers).toMatchObject({ 'content-type': 'image/webp', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'", 'cache-control': 'private, max-age=31536000, immutable' });
    for (const [articleId, imageId] of [[id, pending], [id, UNKNOWN], [id, 'nada'], [UNKNOWN, shown], ['nada', shown]] as const) expect(w.problem(await imageOf(articleId, imageId).expect(404)).code).toBe('ARTICLE_IMAGE_NOT_FOUND');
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
    await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200); // a product of their group published it
    await w.as(w.http.get(`/v1/me/articles/${id}`), await w.groupCustomer(await w.group())).expect(404); // and none of this other group
  });

  describe('what a customer read (ADR-0170 §4, §10)', () => {
    const reading = (who: Headers, articleId: string, body: object = {}) => w.as(w.http.put(`/v1/me/articles/${articleId}/reading`), who).send({ place: 'REQUEST', ...body });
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
      const [keys, invite, unread] = [await published(), await published({ title: 'Invitar a alguien' }), await published({ title: 'Sin leer' })];
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      await reading(customer, keys).expect(204);
      await reading(customer, keys, { resolved: false }).expect(204);
      await reading(customer, invite, { place: 'ACADEMY' }).expect(204);
      await reading(other, unread, { resolved: true }).expect(204);
      const { ticketId } = await opens(customer);

      expect((await ofTicket(w.agent(w.ada), ticketId)).map(({ readAt, ...rest }) => ({ ...rest, at: typeof readAt })).sort((a, b) => a.title.localeCompare(b.title))).toEqual([
        { articleId: keys, title: 'Cambiar la clave', place: 'REQUEST', resolved: false, published: true, at: 'string' },
        { articleId: invite, title: 'Invitar a alguien', place: 'ACADEMY', resolved: null, published: true, at: 'string' },
      ]);
      for (const outsider of [editor, w.agent(w.bob)]) expect(await ofTicket(outsider, ticketId)).toEqual([]);
      expect(await ofTicket(w.agent(w.ada), UNKNOWN)).toEqual([]);
      await w.as(w.http.get(`/v1/knowledge/tickets/${ticketId}/readings`), customer).expect(401);
    });

    it('is told on the page of the contact to anybody with a role in Desk in the product, and to nobody else', async () => {
      const agent = async (name: string, grant: (agentId: string) => Promise<unknown> = () => Promise.resolve()): Promise<Headers> => {
        const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: name }));
        await grant(agentId);
        return { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
      };
      const viewer = await agent('Vera Viewer', async (agentId) => expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role: 'VIEWER' })));
      const dojoOnly = await agent('Dora Dojo', async (agentId) => expectOk(await w.app.get(GrantKnowledgeRole).execute({ actor: admin, agentId, productId: w.productA, role: 'AUTHOR' })));
      const nobody = await agent('Nora Nobody');
      const ofContact = async (who: Headers, contactId: string) => contactArticleReadingListSchema.parse((await w.as(w.http.get(`/v1/knowledge/readers/${contactId}/readings`), who).expect(200)).body).items;

      const id = await published();
      const customer = await w.customer();
      await reading(customer, id, { resolved: false }).expect(204);
      await w.as(w.http.put(`/v1/me/articles/${id}/completion`), customer).send({ number: 1 }).expect(200);
      const { contactId } = await opens(customer);

      for (const who of [viewer, w.agent(w.ada), boss]) {
        expect(await ofContact(who, contactId)).toMatchObject([{ productId: w.productA, articleId: id, title: 'Cambiar la clave', place: 'REQUEST', resolved: false, published: true, completed: true }]);
      }
      for (const outsider of [dojoOnly, editor, w.agent(w.bob), nobody]) expect(await ofContact(outsider, contactId)).toEqual([]);
      expect(await ofContact(viewer, UNKNOWN)).toEqual([]);
      for (const who of [customer, w.service(w.serviceKeyA)]) await w.as(w.http.get(`/v1/knowledge/readers/${contactId}/readings`), who).expect(401);
      expect(await kept(viewer, contactId)).toEqual([]); // how much is kept is still the administrator's
    });

    it('is kept only of what they could read, and says where', async () => {
      const [id, draft] = [await published(), await drafted()];
      const customer = await w.customer();
      for (const hidden of [draft, UNKNOWN, 'nada']) expect(w.problem(await reading(customer, hidden).expect(404)).code).toBe('ARTICLE_NOT_FOUND');
      for (const place of [undefined, 'MAIL']) await reading(customer, id, { place }).expect(422);
      await reading(customer, id, { resolved: 'sí' }).expect(422);
      await reading(customer, id, { text: CANARY }).expect(422);
      for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) await reading(who, id).expect(401);
      expect(await w.count('article_readings')).toBe(0);
    });

    it('is no event, and the administrator of the product erases all of it', async () => {
      const id = await published();
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      for (const who of [customer, other]) await reading(who, id).expect(204);
      const { ticketId, contactId } = await opens(customer);
      expect(await w.connection.collection('outbox').countDocuments({ type: /reading|read/ })).toBe(0);

      expect(await kept(boss, contactId)).toEqual([{ productId: w.productA, readings: 1, completed: 0, passed: 0, attempts: 0, certificates: 0 }]);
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
      const group = await w.group();
      await w.groupAlias(group, w.productA, 'Mi cuenta');
      const id = await published();
      const customer = await w.groupCustomer(group, { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' });
      await reading(customer, UNKNOWN).expect(404);
      expect(await contacts(boss)).toEqual([]);

      await reading(customer, id).expect(204);
      await reading(customer, id, { resolved: true }).expect(204);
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

      expect(await kept(boss, contactId)).toEqual([{ productId: w.productA, readings: 1, completed: 0, passed: 0, attempts: 0, certificates: 0 }]);
      await erase(boss, contactId).expect(204);
      expect(await kept(boss, contactId)).toEqual([]);
      expect((await contacts(boss)).map((contact) => contact.id)).toEqual([contactId]); // what they read is gone, the contact is not
    });

    it('is all that ties them to the product: they go when it is deleted, and are a contact again when they come back through the group', async () => {
      const group = await w.group();
      await w.groupAlias(group, w.productA, 'Mi cuenta');
      const other = await w.groupAlias(group, w.productB, 'Mi otra cuenta');
      const claims = { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' };
      await reading(await w.groupCustomer(group, claims), await published()).expect(204);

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
    const nothing = { opened: 0, resolved: 0, unresolved: 0 };
    const counted = async (query = {}) => articleIndicatorsSchema.parse((await indicators(editor, query).expect(200)).body);

    it('tells who publishes what was shown, opened and answered, and the tickets after it', async () => {
      await turn(true);
      const [keys, invite] = [await published(), await published({ title: 'Invitar a alguien' })];
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      await shown(customer, { articleIds: [keys, invite] }).expect(204);
      await shown(other, { articleIds: [keys] }).expect(204);
      const reading = (who: Headers, body: object) => w.as(w.http.put(`/v1/me/articles/${keys}/reading`), who).send(body).expect(204);
      await reading(customer, { place: 'REQUEST', resolved: false });
      await reading(other, { place: 'REQUEST', resolved: true });
      await reading(other, { place: 'ACADEMY', resolved: true });
      await w.as(w.http.post('/v1/tickets'), customer).send({ topicId, body: 'Sigo sin entrar' }).expect(201);
      await w.dispatcher.drain();

      expect(await counted()).toEqual({
        suggestsArticles: true,
        totals: { shown: 3, opened: 2, resolved: 1, unresolved: 1, tickets: 1, academy: { opened: 1, resolved: 1, unresolved: 0 } },
        items: [
          { articleId: keys, title: 'Cambiar la clave', published: true, topicIds: [topicId], shown: 2, opened: 2, resolved: 1, unresolved: 1, tickets: 1, academy: { opened: 1, resolved: 1, unresolved: 0 }, reviewOn: expect.any(String) as string, improve: ['ANSWERS', 'TICKETS'] },
          { articleId: invite, title: 'Invitar a alguien', published: true, topicIds: [topicId], shown: 1, opened: 0, resolved: 0, unresolved: 0, tickets: 0, academy: nothing, reviewOn: expect.any(String) as string, improve: [] },
        ],
      });
      expect((await counted({ from: hours(-72), to: hours(-48) })).totals).toEqual({ shown: 0, ...nothing, tickets: 0, academy: nothing });
      await indicators(boss).expect(200);
      for (const outsider of [w.agent(w.ada), w.agent(w.bob)]) expect(w.problem(await indicators(outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await indicators(editor, { productId: w.productB }).expect(403);
      await indicators(customer).expect(401);
      await indicators(editor, { from: hours(24), to: hours(-24) }).expect(422);
      await indicators(editor, { from: hours(-24 * 400) }).expect(422);
    });

    it('says why each article is to improve: its «No», the tickets after it, or its review near', async () => {
      const [doubted, ticketed, due, fine] = [await published(), await published({ title: 'Invitar a alguien' }), await published({ title: 'Descargar una factura' }), await published({ title: 'Cambiar el nombre' })];
      const tomorrow = hours(24).slice(0, 10);
      const { review } = (await w.as(w.http.get(`/v1/knowledge/articles/${due}`), editor).expect(200)).body as { review: { owner: { agentId: string } } };
      await w.as(w.http.put(`/v1/knowledge/articles/${due}/review`), editor).send({ expectedVersion: 2, ownerId: review.owner.agentId, reviewOn: tomorrow }).expect(200);
      const [customer, other] = [await w.customer(), await w.customer({ sub: 'other-1', email: 'other@example.test' })];
      await w.as(w.http.put(`/v1/me/articles/${doubted}/reading`), customer).send({ place: 'REQUEST', resolved: false }).expect(204);
      await w.as(w.http.put(`/v1/me/articles/${ticketed}/reading`), other).send({ place: 'REQUEST' }).expect(204);
      await w.as(w.http.post('/v1/tickets'), other).send({ topicId, body: 'Sigo sin entrar' }).expect(201);
      await w.dispatcher.drain();

      const told = Object.fromEntries((await counted()).items.map(({ articleId, reviewOn, improve }) => [articleId, [reviewOn, improve]]));
      expect(told).toEqual({ [doubted]: [expect.any(String), ['ANSWERS']], [ticketed]: [expect.any(String), ['TICKETS']], [due]: [tomorrow, ['REVIEW_DUE']], [fine]: [expect.any(String), []] });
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
