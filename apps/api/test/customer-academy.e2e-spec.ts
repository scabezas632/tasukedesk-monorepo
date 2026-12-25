import { academySchema, academySectionSchema, knowledgeSettingsSchema, offeredArticleListSchema } from '@tasuke/contracts';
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
  const { w, people, topic, settings, drafted, published, leavesNoTrace } = academyWorld();
  let { editor, boss, topicId } = people();
  beforeEach(() => void ({ editor, boss, topicId } = people()));

  const academy = async (who: Headers) => academySchema.strict().parse((await w.as(w.http.get('/v1/me/academy'), who).expect(200)).body);
  const askSection = (who: Headers, id: string) => w.as(w.http.get(`/v1/me/academy/sections/${id}`), who);
  const section = async (who: Headers, id: string) => academySectionSchema.strict().parse((await askSection(who, id).expect(200)).body);
  const search = (who: Headers, body: object) => w.as(w.http.post('/v1/me/article-search'), who).send(body);
  const found = async (who: Headers, q: string) => offeredArticleListSchema.parse((await search(who, { q, language: 'es' }).expect(200)).body).items.map(({ title }) => title);

  it('is gone through by the topics of the product, with its suggestions off', async () => {
    const [keys, gone] = [await topic('Claves', topicId), await topic('Lo que ya no está')];
    const [enter, change, loose] = [await published({ title: 'Entrar' }), await published({ topicIds: [keys] }), await published({ title: 'Suelto', topicIds: [gone] })];
    expectOk(await w.app.get(ArchiveTopic).execute({ actor: adminOf(w.productA), topicId: gone }));
    await drafted({ title: 'Borrador' });
    await topic('Vacío');
    const customer = await w.customer();
    const offered = (id: string, title: string) => ({ id, title, summary: 'Los pasos', language: 'es' });
    expect(await academy(customer)).toEqual({
      name: null,
      sections: [
        { id: topicId, label: 'Acceso', articleCount: 2, articles: [offered(change, 'Cambiar la clave'), offered(enter, 'Entrar')] },
        { id: 'other', label: null, articleCount: 1, articles: [offered(loose, 'Suelto')] },
      ],
    });
    expect(await section(customer, topicId)).toEqual({ id: topicId, label: 'Acceso', articles: [offered(enter, 'Entrar')], topics: [{ id: keys, name: 'Claves', depth: 1, articles: [offered(change, 'Cambiar la clave')] }] });
    expect(await section(customer, 'other')).toMatchObject({ label: null, articles: [{ id: loose }] });
    for (const id of [keys, gone, 'nada']) expect(w.problem(await askSection(customer, id).expect(404)).code).toBe('ACADEMY_SECTION_NOT_FOUND');
  });

  it('is searched for what its articles say, which reaches neither the database nor the log', async () => {
    await published({ title: 'Invitar a alguien', text: `Le llega un ${CANARY}` });
    await published();
    const customer = await w.customer();
    await leavesNoTrace(CANARY, async () => {
      expect(await found(customer, `mi ${CANARY}`)).toEqual(['Invitar a alguien']);
      expect(await found(customer, CANARY.slice(0, 9))).toEqual(['Invitar a alguien']); // half written
      await search(customer, { q: CANARY.repeat(20) }).expect(422);
      await search(customer, { q: CANARY, sort: CANARY }).expect(422);
      await search(customer, { q: '' }).expect(422);
    });
    expect(await found(customer, 'clave')).toEqual(['Cambiar la clave']);
    expect(await found(customer, 'nadie lo dice')).toEqual([]);
  });

  it('is, for a group, its aliases, and the search of everything its products publish', async () => {
    const group = await w.group();
    const learn = await w.groupAlias(group, w.productA, 'Aprender', 'Quiero aprender');
    await w.groupAlias(group, w.productA, 'Sin nada que leer');
    const guide = await published({ title: 'Primeros pasos', topicIds: [learn.topicId] });
    await published(); // of a topic no alias leads to
    const customer = await w.groupCustomer(group);
    expect(await academy(customer)).toEqual({ name: null, sections: [{ id: learn.aliasId, label: 'Quiero aprender', articleCount: 1, articles: [expect.objectContaining({ id: guide })] }] });
    expect(await section(customer, learn.aliasId)).toMatchObject({ label: 'Quiero aprender', articles: [{ id: guide }], topics: [] });
    await askSection(customer, learn.topicId).expect(404);
    expect(await found(customer, 'clave')).toEqual(['Cambiar la clave']);
    expect(await academy(await w.groupCustomer(await w.group()))).toEqual({ name: null, sections: [] });
  });

  it('is only for customers, each of their own product', async () => {
    await published();
    const foreigner = await w.customer({}, w.productB, 'B');
    expect(await academy(foreigner)).toEqual({ name: null, sections: [] });
    await askSection(foreigner, topicId).expect(404);
    expect(await found(foreigner, 'clave')).toEqual([]);
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await w.as(w.http.get('/v1/me/academy'), who).expect(401);
      await askSection(who, topicId).expect(401);
      await search(who, { q: 'clave' }).expect(401);
    }
  });

  it('has the name that who administers the product gives it, which stays out of the audit trail', async () => {
    const name = (academyName: string | null, who = boss) => settings(who, 'put').send({ suggestsArticles: false, academyName });
    await name('Academia iBuilder', editor).expect(403);
    await name('  Academia iBuilder ').expect(204);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toEqual({ suggestsArticles: false, academyName: 'Academia iBuilder' });
    expect((await academy(await w.customer())).name).toBe('Academia iBuilder');
    expect(w.problem(await name('x'.repeat(81)).expect(422))).toMatchObject({ code: 'INVALID_KNOWLEDGE_SETTINGS', field: 'academyName', reason: 'TOO_LONG' });
    await settings(boss, 'put').send({ suggestsArticles: false }).expect(422);
    await name(null).expect(204);
    expect((await academy(await w.customer())).name).toBeNull();
    await w.dispatcher.drain();
    for (const collection of ['audit_entries', 'outbox']) expect(JSON.stringify(await w.connection.collection(collection).find({}).toArray())).not.toContain('Academia');
    expect(await w.count('audit_entries', { eventType: 'knowledge.settings-changed', 'facts.keys': ['academyName'] })).toBe(2);
  });
});
