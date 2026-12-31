import { academySchema, academySectionSchema, articleLinkListSchema, customerArticleSchema, foundArticleListSchema, knowledgeSettingsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { academyWorld } from './support/academy-world.js';
import { expectOk } from './support/result.js';
import { adminOf } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** What a customer looks for. */
const CANARY = 'canarywordsearched';

/** ADR-0170 §2, §8, §11 through the real app: the academy as a customer opens it in the page of their product, or of their group. */
describe('the academy of a customer (ADR-0170 §2, §8)', () => {
  const { w, people, topic, settings, drafted, published, leavesNoTrace } = academyWorld({ academyPublicUrls: ['https://academia.example.com'] });
  let { editor, boss, topicId } = people();
  beforeEach(() => void ({ editor, boss, topicId } = people()));

  const academy = async (who: Headers) => academySchema.strict().parse((await w.as(w.http.get('/v1/me/academy'), who).expect(200)).body);
  const askSection = (who: Headers, id: string) => w.as(w.http.get(`/v1/me/academy/sections/${id}`), who);
  const section = async (who: Headers, id: string) => academySectionSchema.strict().parse((await askSection(who, id).expect(200)).body);
  const search = (who: Headers, body: object) => w.as(w.http.post('/v1/me/article-search'), who).send(body);
  const items = async (who: Headers, q: string) => foundArticleListSchema.strict().parse((await search(who, { q, language: 'es' }).expect(200)).body).items;
  const found = async (who: Headers, q: string) => (await items(who, q)).map(({ title }) => title);
  /** What is quoted of each article found, with the words that were looked for between brackets. */
  const quoted = async (who: Headers, q: string) => (await items(who, q)).map(({ excerpt }) => excerpt.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('')).join('|');

  it('is gone through by the topics of the product, with its suggestions off', async () => {
    const [keys, gone] = [await topic('Claves', topicId), await topic('Lo que ya no está')];
    const [enter, change, loose] = [await published({ title: 'Entrar' }), await published({ topicIds: [keys] }), await published({ title: 'Suelto', topicIds: [gone] })];
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: gone }));
    await drafted({ title: 'Borrador' });
    await topic('Vacío');
    const customer = await w.customer();
    const offered = (id: string, title: string) => ({ id, title, summary: 'Los pasos', language: 'es', minutes: 1, hasVideo: false, completion: null });
    const named = (id: string, title: string) => ({ id, title, language: 'es', hasVideo: false });
    expect(await academy(customer)).toEqual({
      name: null,
      courses: [],
      current: null,
      sections: [
        { id: topicId, label: 'Acceso', articleCount: 2, first: [named(change, 'Cambiar la clave'), named(enter, 'Entrar')] },
        { id: 'other', label: null, articleCount: 1, first: [named(loose, 'Suelto')] },
      ],
      learningPaths: [],
      certificateCount: 0,
      companyProgress: false,
    });
    expect(await section(customer, topicId)).toEqual({ id: topicId, label: 'Acceso', articles: [offered(enter, 'Entrar')], topics: [{ id: keys, name: 'Claves', depth: 1, articles: [offered(change, 'Cambiar la clave')] }] });
    expect(await section(customer, 'other')).toMatchObject({ label: null, articles: [{ id: loose }] });
    const placeOf = async (id: string) => customerArticleSchema.strict().parse((await w.as(w.http.get(`/v1/me/articles/${id}`), customer).expect(200)).body).section;
    expect([await placeOf(change), await placeOf(loose)]).toEqual([{ id: topicId, label: 'Acceso' }, { id: 'other', label: null }]);
    for (const id of [keys, gone, 'nada']) expect(w.problem(await askSection(customer, id).expect(404)).code).toBe('ACADEMY_SECTION_NOT_FOUND');
  });

  it('is read in the language of the customer, or else in the original one, which it says (ADR-0172 §2, §5, §7)', async () => {
    const [enter, keys] = [await published({ title: 'Entrar' }), await published()];
    const translation = `/v1/knowledge/articles/${enter}/translations/en`;
    const { version } = (await w.as(w.http.put(`${translation}/draft`), editor).send({ title: 'Sign in', summary: 'The steps', text: 'Open **your** mailbox.', expectedVersion: 2 }).expect(200)).body as { version: number };
    await w.as(w.http.post(`${translation}/publish`), editor).send({ original: 1, expectedVersion: version }).expect(200);
    const customer = await w.customer();
    const get = async (path: string, language?: string) => (await w.as(w.http.get(`/v1/me/${path}`).query(language === undefined ? {} : { language }), customer).expect(200)).body as unknown;
    const read = async (id: string, language?: string) => customerArticleSchema.strict().parse(await get(`articles/${id}`, language));
    const told = async (language?: string) => academySectionSchema.strict().parse(await get(`academy/sections/${topicId}`, language)).articles.map(({ title, language: of }) => [title, of]);

    expect(await read(enter, 'en')).toMatchObject({ title: 'Sign in', text: 'Open **your** mailbox.', language: 'en', languages: ['es', 'en'], number: 2 });
    expect(await read(enter)).toMatchObject({ title: 'Entrar', language: 'es', languages: ['es', 'en'], number: 1 });
    expect(await read(keys, 'en')).toMatchObject({ title: 'Cambiar la clave', language: 'es', languages: ['es'] });
    expect([await told('en'), await told()]).toEqual([[['Cambiar la clave', 'es'], ['Sign in', 'en']], [['Cambiar la clave', 'es'], ['Entrar', 'es']]]);
    const looked = async (q: string, language: string) => foundArticleListSchema.strict().parse((await search(customer, { q, language }).expect(200)).body).items.map(({ title, excerpt }) => [title, excerpt.map(({ text }) => text).join('')]);
    expect([await looked('mailbox', 'en'), await looked('mailbox', 'es')]).toEqual([[['Sign in', 'Open your mailbox.']], [['Entrar', 'Los pasos']]]);

    const complete = (body: object) => w.as(w.http.put(`/v1/me/articles/${enter}/completion`), customer).send(body);
    await complete({ number: 2, language: 'en' }).expect(200);
    await w.as(w.http.put(`/v1/me/articles/${enter}/reading`), customer).send({ place: 'ACADEMY', language: 'en' }).expect(204);
    expect((await read(enter)).completion).toMatchObject({ updated: false });
    expect(await w.connection.collection('learning_progress').findOne()).toMatchObject({ articles: [{ number: 2, language: 'en' }] });
    expect(await w.connection.collection('article_readings').findOne()).toMatchObject({ language: 'en' });
    for (const path of [`articles/${enter}`, 'academy', `academy/sections/${topicId}`]) await w.as(w.http.get(`/v1/me/${path}`).query({ language: 'pt' }), customer).expect(422);
    await complete({ number: 2, language: 'pt' }).expect(422);
  });

  it('is searched for what its articles say, and quotes it, which reaches neither the database nor the log', async () => {
    await published({ title: 'Invitar a alguien', text: `Le llega un ${CANARY}` });
    await published();
    const customer = await w.customer();
    await leavesNoTrace(CANARY, async () => {
      expect(await found(customer, `mi ${CANARY}`)).toEqual(['Invitar a alguien']);
      expect(await quoted(customer, CANARY)).toBe(`Le llega un [${CANARY}]`);
      expect(await found(customer, CANARY.slice(0, 9))).toEqual(['Invitar a alguien']); // half written
      await search(customer, { q: CANARY.repeat(20) }).expect(422);
      await search(customer, { q: CANARY, sort: CANARY }).expect(422);
      await search(customer, { q: '' }).expect(422);
    });
    expect(await found(customer, 'clave')).toEqual(['Cambiar la clave']);
    expect(await quoted(customer, 'clave')).toBe('Los pasos'); // its title says it
    expect(await quoted(customer, 'pasos')).toBe('Los [pasos]|Los [pasos]');
    expect(await found(customer, 'nadie lo dice')).toEqual([]);
  });

  it('is, for a group, its aliases, and the search of everything its products publish', async () => {
    const group = await w.group();
    const learn = await w.groupAlias(group, w.productA, 'Aprender', 'Quiero aprender');
    await w.groupAlias(group, w.productA, 'Sin nada que leer');
    const guide = await published({ title: 'Primeros pasos', topicIds: [learn.topicId] });
    await published(); // of a topic no alias leads to
    const customer = await w.groupCustomer(group);
    expect(await academy(customer)).toEqual({ name: null, courses: [], current: null, learningPaths: [], sections: [{ id: learn.aliasId, label: 'Quiero aprender', articleCount: 1, first: [{ id: guide, title: 'Primeros pasos', language: 'es', hasVideo: false }] }], certificateCount: 0, companyProgress: false });
    expect(await section(customer, learn.aliasId)).toMatchObject({ label: 'Quiero aprender', articles: [{ id: guide }], topics: [] });
    expect((await w.as(w.http.get(`/v1/me/articles/${guide}`), customer).expect(200)).body.section).toEqual({ id: learn.aliasId, label: 'Quiero aprender' });
    await askSection(customer, learn.topicId).expect(404);
    expect(await found(customer, 'clave')).toEqual(['Cambiar la clave']);
    expect(await academy(await w.groupCustomer(await w.group()))).toEqual({ name: null, courses: [], current: null, learningPaths: [], sections: [], certificateCount: 0, companyProgress: false });
  });

  it('is only for customers, each of their own product', async () => {
    await published();
    const foreigner = await w.customer({}, w.productB, 'B');
    expect(await academy(foreigner)).toEqual({ name: null, courses: [], current: null, learningPaths: [], sections: [], certificateCount: 0, companyProgress: false });
    await askSection(foreigner, topicId).expect(404);
    expect(await found(foreigner, 'clave')).toEqual([]);
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await w.as(w.http.get('/v1/me/academy'), who).expect(401);
      await askSection(who, topicId).expect(401);
      await search(who, { q: 'clave' }).expect(401);
    }
  });

  it('has the name that who administers the product gives it, which stays out of the audit trail', async () => {
    const name = (academyName: string | null, who = boss) => settings(who, 'patch').send({ academyName });
    await name('Academia iBuilder', editor).expect(403);
    await name('  Academia iBuilder ').expect(204);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toMatchObject({ suggestsArticles: false, academyName: 'Academia iBuilder', academyUrl: null });
    expect((await academy(await w.customer())).name).toBe('Academia iBuilder');
    expect(w.problem(await name('x'.repeat(81)).expect(422))).toMatchObject({ code: 'INVALID_KNOWLEDGE_SETTINGS', field: 'academyName', reason: 'TOO_LONG' });
    await settings(boss, 'patch').send({ academyTitle: 'Academia iBuilder' }).expect(422);
    await name(null).expect(204);
    expect((await academy(await w.customer())).name).toBeNull();
    await w.dispatcher.drain();
    for (const collection of ['audit_entries', 'outbox']) expect(JSON.stringify(await w.connection.collection(collection).find({}).toArray())).not.toContain('Academia');
    expect(await w.count('audit_entries', { eventType: 'knowledge.settings-changed', 'facts.keys': ['academyName'] })).toBe(2);
  });

  describe('linked in a reply (ADR-0170 §4, §8)', () => {
    const askLinks = (who: Headers, body: object = { q: '', topicId: null }, productId = w.productA) => w.as(w.http.post(`/v1/knowledge/products/${productId}/article-links`), who).send(body);
    const links = async (who: Headers, body?: object) => articleLinkListSchema.strict().parse((await askLinks(who, body).expect(200)).body).items;
    const page = (academyUrl: string | null, who = boss) => settings(who, 'patch').send({ academyUrl });

    it('takes who administers the product saying where it is, and nothing else changes', async () => {
      const agent = w.agent(w.ada);
      const [enter, invoice] = [await published({ title: 'Entrar' }), await published({ title: 'Bajar una factura', topicIds: [await topic('Facturas')] })];
      await drafted({ title: 'Borrador' });
      expect(await links(agent)).toEqual([]);

      await page('https://app.example.com/academia', editor).expect(403);
      for (const wrong of ['academia', 'http://app.example.com/academia', 'https://ana:clave@app.example.com']) expect(w.problem(await page(wrong).expect(422))).toMatchObject({ code: 'INVALID_KNOWLEDGE_SETTINGS', field: 'academyUrl', reason: 'INVALID' });
      await settings(boss, 'patch').send({ academyName: 'Academia iBuilder' }).expect(204);
      await page(` https://app.example.com/academia?tasuke-article=${enter} `).expect(204);
      expect((await settings(boss).expect(200)).body).toMatchObject({ suggestsArticles: false, academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia' });

      const link = (id: string, title: string, matchesTopic: boolean) => ({ id, title, summary: 'Los pasos', language: 'es', translations: [], url: `https://app.example.com/academia?tasuke-article=${id}`, matchesTopic });
      expect(await links(agent, { q: '', topicId })).toEqual([link(enter, 'Entrar', true), link(invoice, 'Bajar una factura', false)]);
      expect(await links(agent)).toEqual([link(invoice, 'Bajar una factura', false), link(enter, 'Entrar', false)]);
      expect(await links(editor, { q: 'factura', topicId })).toEqual([link(invoice, 'Bajar una factura', false)]);

      await page('').expect(204);
      expect(await links(agent)).toEqual([]);
      await w.dispatcher.drain();
      for (const collection of ['audit_entries', 'outbox']) expect(JSON.stringify(await w.connection.collection(collection).find({}).toArray())).not.toContain('app.example.com');
      expect(await w.count('audit_entries', { eventType: 'knowledge.settings-changed', 'facts.keys': ['academyUrl'] })).toBe(2);
    });

    it('is read in the portal of the product while it is on, unless its administrator said another page (ADR-0176 §1)', async () => {
      const agent = w.agent(w.ada);
      const id = await published({ title: 'Entrar' });
      const portal = (changes: object) => w.as(w.http.patch(`/v1/knowledge/products/${w.productA}/portal`), boss).send(changes).expect(204);
      const urls = async () => (await links(agent)).map(({ url }) => url);
      const inUse = async () => knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body).portal;

      await portal({ on: true, domain: 'academia.example.com', accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' });
      expect(await urls()).toEqual([`https://academia.example.com/?tasuke-article=${id}`]);
      expect(await inUse()).toEqual({ url: 'https://academia.example.com', ofGroup: false });
      await page('https://app.example.com/academia').expect(204);
      expect(await urls()).toEqual([`https://app.example.com/academia?tasuke-article=${id}`]);
      expect(await inUse()).toEqual({ url: 'https://academia.example.com', ofGroup: false });
      await page(null).expect(204);
      await portal({ on: false });
      expect([await urls(), await inUse()]).toEqual([[], null]);
    });

    it('is looked for without a trace, and only by who has a role in the product', async () => {
      await page('https://app.example.com/academia').expect(204);
      await published({ title: 'Invitar a alguien', text: `Le llega un ${CANARY}` });
      await leavesNoTrace(CANARY, async () => {
        expect((await links(w.agent(w.ada), { q: `un ${CANARY}`, topicId: null })).map(({ title }) => title)).toEqual(['Invitar a alguien']);
        await askLinks(w.agent(w.ada), { q: CANARY.repeat(20), topicId: null }).expect(422);
        await askLinks(w.agent(w.ada), { q: CANARY }).expect(422);
      });
      for (const who of [w.agent(w.bob), w.agent(w.root)]) expect(w.problem(await askLinks(who).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      for (const who of [await w.customer(), w.service(w.serviceKeyA)]) await askLinks(who).expect(401);
    });
  });
});
