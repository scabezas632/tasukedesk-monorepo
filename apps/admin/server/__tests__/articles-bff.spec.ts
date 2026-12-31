import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the articles of Dojo (ADR-0170 §1, §9) as the panel meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a request, pass it to the
 * API through the SDK as the agent, and forward the answer or the Problem Details as they are; who may do what with which article is the API's to judge.
 */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const ARTICLE = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const content = { title: 'Cambiar la clave', summary: 'Los pasos', text: '# Pasos', topicIds: [], language: 'es' };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});
const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the articles of Dojo (ADR-0170 §1)', () => {
  it('reads the list, an article, its versions, and the topics and the authors of the product', async () => {
    const answers: Array<[string, string]> = [
      [`/api/knowledge/articles?productId=${PRODUCT}`, `/v1/knowledge/articles?productId=${PRODUCT}`],
      [`/api/knowledge/articles/${ARTICLE}`, `/v1/knowledge/articles/${ARTICLE}`],
      [`/api/knowledge/articles/${ARTICLE}/versions`, `/v1/knowledge/articles/${ARTICLE}/versions`],
      [`/api/knowledge/articles/${ARTICLE}/versions/2`, `/v1/knowledge/articles/${ARTICLE}/versions/2`],
      [`/api/knowledge/products/${PRODUCT}/topics`, `/v1/knowledge/products/${PRODUCT}/topics`],
      [`/api/knowledge/products/${PRODUCT}/authors`, `/v1/knowledge/products/${PRODUCT}/authors`],
    ];
    for (const [route, path] of answers) {
      api.stub('GET', path, { status: 200, body: { from: path } });
      const response = await send(jar, route);
      expect([route, response.status, await response.json()]).toEqual([route, 200, { from: path }]);
    }
  });

  it('reads and changes what the product decided of its academy, one setting or several, and refuses what is none of them', async () => {
    const path = `/v1/knowledge/products/${PRODUCT}/settings`;
    const route = `/api/knowledge/products/${PRODUCT}/settings`;
    const settings = { suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false, certificateAddress: { url: 'https://academia.example.com', forCustomers: true } };
    const certificate = { header: 'band', frame: 'classic', medal: true, title: { es: '', en: 'Certificate' }, signature: null };
    api.stub('GET', path, { status: 200, body: settings });
    expect(await (await send(jar, route)).json()).toEqual(settings);
    for (const changes of [{ suggestsArticles: true }, { sharesCertificates: true }, { showsCompanyProgress: true }, { academyName: 'Academia Obralia', academyUrl: 'https://app.obralia.example/academia' }, { academyName: null, academyUrl: null }, { certificate }, { certificate: { ...certificate, signature: { name: 'Elena Prado', role: '' } } }]) {
      api.clearCalls();
      api.stub('PATCH', path, { status: 204 });
      expect((await mutate(jar, 'PATCH', route, changes)).status).toBe(204);
      expect(callTo('PATCH', path)?.body).toEqual(changes);
    }
    api.clearCalls();
    for (const body of [{ suggestsArticles: 'yes' }, { sharesCertificates: 'yes' }, { showsCompanyProgress: 'yes' }, { academyName: 'a'.repeat(321) }, { academyUrl: 'a'.repeat(2001) }, { academyUrl: 1 }, { suggestsArticles: true, other: 1 }, { certificate: { ...certificate, frame: 'gold' } }, { certificate: { header: 'band' } }, { certificate: { ...certificate, other: 1 } }, { certificate: { ...certificate, title: { es: 'a'.repeat(161), en: '' } } }, { certificate: { ...certificate, signature: { name: 'a'.repeat(321), role: '' } } }]) expect((await mutate(jar, 'PATCH', route, body)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('asks for the articles a reply may link, what is looked for in the body and never in an address (ADR-0170 §4)', async () => {
    const path = `/v1/knowledge/products/${PRODUCT}/article-links`;
    const route = `/api/knowledge/products/${PRODUCT}/article-links`;
    const answer = { items: [{ id: ARTICLE, title: 'Cambiar la clave', summary: 'Los pasos', url: `https://app.obralia.example/?tasuke-article=${ARTICLE}`, matchesTopic: true }] };
    api.stub('POST', path, { status: 200, body: answer });
    const asked = { q: 'clave', topicId: ARTICLE };
    const response = await mutate(jar, 'POST', route, asked);
    expect([response.status, await response.json()]).toEqual([200, answer]);
    expect(callTo('POST', path)?.body).toEqual(asked);
    api.clearCalls();
    for (const body of [{ q: 'clave' }, { q: 'a'.repeat(201), topicId: null }, { q: '', topicId: 'acceso' }, { q: '', topicId: null, sort: 1 }]) expect((await mutate(jar, 'POST', route, body)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('reads how the articles did in a period and the tickets of each topic, and refuses what is not a period', async () => {
    const [from, to] = ['2026-11-25T03:00:00.000Z', '2026-12-25T03:00:00.000Z'];
    const did = { shown: 4, opened: 3, resolved: 1, unresolved: 1, tickets: 1 };
    const indicators = { suggestsArticles: true, totals: did, items: [{ articleId: ARTICLE, title: 'Cambiar la clave', published: true, topicIds: [], ...did }] };
    const period = new URLSearchParams({ from, to }).toString();
    api.stub('GET', `/v1/knowledge/products/${PRODUCT}/indicators?${period}`, { status: 200, body: indicators });
    expect(await (await send(jar, `/api/knowledge/products/${PRODUCT}/indicators?${period}`)).json()).toEqual(indicators);

    const created = new URLSearchParams({ productId: PRODUCT, createdFrom: from, createdTo: to }).toString();
    const counts = { counts: [{ topicId: ARTICLE, count: 1000, capped: true }, { topicId: null, count: 2, capped: false }] };
    api.stub('GET', `/v1/tickets/topic-counts?${created}`, { status: 200, body: counts });
    expect(await (await send(jar, `/api/tickets/topic-counts?${created}`)).json()).toEqual(counts);

    api.clearCalls();
    for (const query of [`from=${from}`, `from=yesterday&to=${to}`, `${period}&articleId=${ARTICLE}`]) expect((await send(jar, `/api/knowledge/products/${PRODUCT}/indicators?${query}`)).status).toBe(422);
    expect((await send(jar, `/api/knowledge/products/ana/indicators?${period}`)).status).toBe(422);
    for (const query of [`productId=${PRODUCT}`, `${created}&topicId=${ARTICLE}`, created.replace(PRODUCT, 'ana')]) expect((await send(jar, `/api/tickets/topic-counts?${query}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('reads what a customer read before a ticket and how much is kept of them, and erases it', async () => {
    const [ticket, contact] = [ARTICLE, '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04'];
    const read = { items: [{ articleId: ARTICLE, title: 'Cambiar la clave', readAt: '2026-12-24T12:00:00.000Z', resolved: false, published: true }] };
    api.stub('GET', `/v1/knowledge/tickets/${ticket}/readings`, { status: 200, body: read });
    expect(await (await send(jar, `/api/knowledge/tickets/${ticket}/readings`)).json()).toEqual(read);

    const kept = { items: [{ productId: PRODUCT, readings: 3, completed: 2 }] };
    api.stub('GET', `/v1/knowledge/readers/${contact}`, { status: 200, body: kept });
    expect(await (await send(jar, `/api/knowledge/readers/${contact}`)).json()).toEqual(kept);

    const opened = { items: [{ productId: PRODUCT, articleId: ARTICLE, title: 'Cambiar la clave', place: 'ACADEMY', readAt: '2026-12-24T12:00:00.000Z', resolved: true, published: true, completed: true }] };
    api.stub('GET', `/v1/knowledge/readers/${contact}/readings`, { status: 200, body: opened });
    expect(await (await send(jar, `/api/knowledge/readers/${contact}/readings`)).json()).toEqual(opened);

    const path = `/v1/knowledge/products/${PRODUCT}/readers/${contact}`;
    api.stub('DELETE', path, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/knowledge/products/${PRODUCT}/readers/${contact}`)).status).toBe(204);
    expect(callTo('DELETE', path)).toBeDefined();

    api.clearCalls();
    expect((await send(jar, '/api/knowledge/tickets/OBR-1/readings')).status).toBe(422);
    expect((await send(jar, '/api/knowledge/readers/ana@example.test')).status).toBe(422);
    expect((await send(jar, '/api/knowledge/readers/ana@example.test/readings')).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api/knowledge/products/${PRODUCT}/readers/ana`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('changes who is in charge and the day of the review, and refuses what is not a day', async () => {
    const review = { expectedVersion: 3, ownerId: PRODUCT, reviewOn: '2027-06-24' };
    api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/review`, { status: 200, body: { version: 4 } });
    const change = (body: object) => mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/review`, body);
    expect(await (await change(review)).json()).toEqual({ version: 4 });
    expect(callTo('PUT', `/v1/knowledge/articles/${ARTICLE}/review`)?.body).toEqual(review);
    expect((await change({ ...review, reviewOn: null })).status).toBe(200);
    for (const wrong of [{ reviewOn: 'mañana' }, { ownerId: 'Ana' }, { state: 'CURRENT' }]) expect((await change({ ...review, ...wrong })).status).toBe(422);
  });

  it('creates a draft and saves it with the version the agent read', async () => {
    api.stub('POST', '/v1/knowledge/articles', { status: 201, body: { id: ARTICLE, version: 1 } });
    const created = await mutate(jar, 'POST', '/api/knowledge/articles', { ...content, productId: PRODUCT });
    expect([created.status, await created.json()]).toEqual([200, { id: ARTICLE, version: 1 }]);
    expect(callTo('POST', '/v1/knowledge/articles')?.body).toEqual({ ...content, productId: PRODUCT });
    api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/draft`, { status: 200, body: { version: 2 } });
    expect(await (await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/draft`, { ...content, expectedVersion: 1 })).json()).toEqual({ version: 2 });
    expect(callTo('PUT', `/v1/knowledge/articles/${ARTICLE}/draft`)?.body).toEqual({ ...content, expectedVersion: 1 });
  });

  it.each(['publish', 'archive', 'restore', 'discard-draft', 'renew'])('asks the API to %s the version the agent read', async (action) => {
    api.stub('POST', `/v1/knowledge/articles/${ARTICLE}/${action}`, { status: 200, body: { version: 4 } });
    const response = await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/${action}`, { expectedVersion: 3 });
    expect([response.status, await response.json()]).toEqual([200, { version: 4 }]);
    expect(callTo('POST', `/v1/knowledge/articles/${ARTICLE}/${action}`)?.body).toEqual({ expectedVersion: 3 });
    expect((await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/${action}`, {})).status).toBe(422);
  });

  it('publishes with the mark of a change that matters, and with nothing else (ADR-0170 §5)', async () => {
    const [route, path] = [`/api/knowledge/articles/${ARTICLE}/publish`, `/v1/knowledge/articles/${ARTICLE}/publish`];
    api.stub('POST', path, { status: 200, body: { version: 4 } });
    expect((await mutate(jar, 'POST', route, { expectedVersion: 3, changeMatters: true })).status).toBe(200);
    expect(callTo('POST', path)?.body).toEqual({ expectedVersion: 3, changeMatters: true });
    api.clearCalls();
    for (const body of [{ expectedVersion: 3, changeMatters: 'yes' }, { expectedVersion: 3, reason: 'x' }]) expect((await mutate(jar, 'POST', route, body)).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/archive`, { expectedVersion: 3, changeMatters: true })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it.each(['articles', 'courses'])('reads who completed one of the %s, page by page (ADR-0170 §9)', async (kind) => {
    const [route, path] = [`/api/knowledge/${kind}/${ARTICLE}/completions`, `/v1/knowledge/${kind}/${ARTICLE}/completions`];
    const page = { total: 30, items: [{ contactId: PRODUCT, name: 'Ana Rojas', company: 'Constructora Sur', completedAt: '2026-12-24T12:00:00.000Z' }], nextCursor: 'abc' };
    api.stub('GET', `${path}?limit=20&cursor=abc`, { status: 200, body: page });
    expect(await (await send(jar, `${route}?limit=20&cursor=abc`)).json()).toEqual(page);
    api.clearCalls();
    for (const query of ['limit=0', 'limit=101', 'q=ana']) expect((await send(jar, `${route}?${query}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('sends which subtitles the video has in each language, and nothing of them when the page says nothing (ADR-0179 §5)', async () => {
    for (const [route, language] of [['draft', undefined], ['translations/en/draft', 'en']] as const) {
      api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/${route}`, { status: 200, body: { version: 2 } });
      const { title, summary, text } = content;
      const written = language === undefined ? content : { title, summary, text };
      for (const more of [{ captions: PRODUCT }, { captions: null }, {}]) {
        const body = { ...written, ...more, expectedVersion: 1 };
        expect((await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/${route}`, body)).status).toBe(200);
        expect(api.calls.at(-1)?.body).toEqual(body);
      }
      expect((await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/${route}`, { ...written, captions: 'nada', expectedVersion: 1 })).status).toBe(422);
    }
  });

  it('sends the screen that each language names, and nothing of it when the page says nothing (ADR-0189)', async () => {
    const screen = { name: 'Documentos', url: 'https://app.example.test' };
    for (const [route, translated] of [['draft', false], ['translations/en/draft', true]] as const) {
      api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/${route}`, { status: 200, body: { version: 2 } });
      const { title, summary, text } = content;
      const written = translated ? { title, summary, text } : content;
      for (const more of [{ screen }, { screen: null }, {}]) {
        const body = { ...written, ...more, expectedVersion: 1 };
        expect((await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/${route}`, body)).status).toBe(200);
        expect(api.calls.at(-1)?.body).toEqual(body);
      }
      for (const wrong of [{ name: 'Documentos' }, { ...screen, other: 1 }]) expect((await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/${route}`, { ...written, screen: wrong, expectedVersion: 1 })).status).toBe(422);
    }
  });

  it('sends which sound the video has in a translation, and never in the original (ADR-0179 §6)', async () => {
    const route = `/articles/${ARTICLE}/translations/en/draft`;
    api.stub('PUT', `/v1/knowledge${route}`, { status: 200, body: { version: 2 } });
    const { title, summary, text } = content;
    for (const audio of [PRODUCT, null]) {
      const body = { title, summary, text, audio, expectedVersion: 1 };
      expect((await mutate(jar, 'PUT', `/api/knowledge${route}`, body)).status).toBe(200);
      expect(api.calls.at(-1)?.body).toEqual(body);
    }
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api/knowledge${route}`, { title, summary, text, audio: 'nada', expectedVersion: 1 })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/draft`, { ...content, audio: PRODUCT, expectedVersion: 1 })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('says that the agent is editing and that they left', async () => {
    const editors = { others: [{ agentId: PRODUCT, displayName: 'Ana' }] };
    api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/editing`, { status: 200, body: editors });
    api.stub('DELETE', `/v1/knowledge/articles/${ARTICLE}/editing`, { status: 204 });
    expect(await (await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/editing`)).json()).toEqual(editors);
    expect((await mutate(jar, 'DELETE', `/api/knowledge/articles/${ARTICLE}/editing`)).status).toBe(204);
  });

  it('refuses a shape it does not know before it reaches the API', async () => {
    for (const body of [{ ...content }, { ...content, productId: 'acme' }, { ...content, productId: PRODUCT, status: 'PUBLISHED' }, { ...content, productId: PRODUCT, language: 'fr' }]) {
      expect((await mutate(jar, 'POST', '/api/knowledge/articles', body)).status).toBe(422);
    }
    expect((await send(jar, '/api/knowledge/articles')).status).toBe(422);
    expect((await send(jar, '/api/knowledge/articles/clave')).status).toBe(422);
    expect((await send(jar, `/api/knowledge/articles/${ARTICLE}/versions/last`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('takes the text of an article with the transcript of a long video, and no more than the API reads', async () => {
    const path = `/v1/knowledge/articles/${ARTICLE}/draft`;
    api.stub('PUT', path, { status: 200, body: { version: 2 } });
    const save = (length: number) => mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/draft`, { ...content, text: 'x'.repeat(length), expectedVersion: 1 });
    expect((await save(100_000)).status).toBe(200);
    expect((await save(100_001)).status).toBe(422);
    expect(api.calls).toHaveLength(1);
  });

  it.each([
    ['CONCURRENT_MODIFICATION', 409],
    ['INVALID_ARTICLE', 422],
    ['ARTICLE_NOT_ALLOWED', 403],
    ['ARTICLE_NOT_FOUND', 404],
  ])('forwards %s with its status and its field, so the panel can say why in words', async (code, status) => {
    api.stub('POST', `/v1/knowledge/articles/${ARTICLE}/publish`, { status, code, field: 'summary', reason: 'REQUIRED' });
    const response = await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/publish`, { expectedVersion: 1 });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, field: 'summary', reason: 'REQUIRED' } });
  });
});

describe('the courses of Dojo (ADR-0170 §5)', () => {
  const COURSE = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
  const course = { title: 'Primeros pasos', description: 'Para empezar', articleIds: [ARTICLE], certificate: true };

  it('lists those of a product and reads one', async () => {
    for (const [route, of] of [[`/api/knowledge/courses?productId=${PRODUCT}`, `/v1/knowledge/courses?productId=${PRODUCT}`], [`/api/knowledge/courses/${COURSE}`, `/v1/knowledge/courses/${COURSE}`]] as const) {
      api.stub('GET', of, { status: 200, body: { from: of } });
      expect(await (await send(jar, route)).json()).toEqual({ from: of });
    }
  });

  it('creates one, saves it at the version the agent read, and publishes, archives and restores it', async () => {
    api.stub('POST', '/v1/knowledge/courses', { status: 201, body: { id: COURSE, version: 1 } });
    const created = await mutate(jar, 'POST', '/api/knowledge/courses', { ...course, productId: PRODUCT });
    expect([created.status, await created.json()]).toEqual([200, { id: COURSE, version: 1 }]);
    expect(callTo('POST', '/v1/knowledge/courses')?.body).toEqual({ ...course, productId: PRODUCT });
    api.stub('PUT', `/v1/knowledge/courses/${COURSE}`, { status: 200, body: { version: 2 } });
    expect(await (await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, { ...course, expectedVersion: 1 })).json()).toEqual({ version: 2 });
    expect(callTo('PUT', `/v1/knowledge/courses/${COURSE}`)?.body).toEqual({ ...course, expectedVersion: 1 });
    for (const action of ['publish', 'archive', 'restore']) {
      api.stub('POST', `/v1/knowledge/courses/${COURSE}/${action}`, { status: 200, body: { version: 3 } });
      expect(await (await mutate(jar, 'POST', `/api/knowledge/courses/${COURSE}/${action}`, { expectedVersion: 2 })).json()).toEqual({ version: 3 });
      expect(callTo('POST', `/v1/knowledge/courses/${COURSE}/${action}`)?.body).toEqual({ expectedVersion: 2 });
    }
  });

  it('passes on who a course is for, in each language, which a path does not say (ADR-0178 §2)', async () => {
    const translations = [{ language: 'en', title: 'First steps', description: 'To begin', audience: 'For the site' }];
    const body = { ...course, audience: 'Para terreno', translations, expectedVersion: 1 };
    api.stub('PUT', `/v1/knowledge/courses/${COURSE}`, { status: 200, body: { version: 2 } });
    expect((await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, body)).status).toBe(200);
    expect(callTo('PUT', `/v1/knowledge/courses/${COURSE}`)?.body).toEqual(body);
    api.clearCalls();
    const path = { title: 'Para administrar', description: 'En orden', courseIds: [COURSE], certificate: false, expectedVersion: 1 };
    for (const more of [{ audience: 'Para terreno' }, { translations }]) expect((await mutate(jar, 'PUT', `/api/knowledge/learning-paths/${COURSE}`, { ...path, ...more })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('passes on the sections of a course, and refuses a shape of them it does not know (ADR-0177 §2)', async () => {
    const section = { title: 'Uno', translations: [{ language: 'en', title: 'One' }], articleIds: [ARTICLE] };
    const body = { ...course, sections: [section, { title: 'Dos', translations: [], articleIds: [] }] };
    api.stub('PUT', `/v1/knowledge/courses/${COURSE}`, { status: 200, body: { version: 2 } });
    expect((await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, { ...body, expectedVersion: 1 })).status).toBe(200);
    expect(callTo('PUT', `/v1/knowledge/courses/${COURSE}`)?.body).toEqual({ ...body, expectedVersion: 1 });
    api.clearCalls();
    for (const sections of [Array.from({ length: 21 }, () => section), [{ ...section, id: ARTICLE }], [{ title: 'Uno', articleIds: [] }]]) {
      expect((await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, { ...course, sections, expectedVersion: 1 })).status).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('passes on the image of a course, or that it has none, which a path does not say (ADR-0182 §2)', async () => {
    api.stub('PUT', `/v1/knowledge/courses/${COURSE}`, { status: 200, body: { version: 2 } });
    for (const image of [{ kind: 'DRAWING', drawing: 'TEAM' }, { kind: 'DRAWING', drawing: 'CONSTRUCTION_CRANE', variant: 'SECOND' }, { kind: 'UPLOADED', imageId: ARTICLE }, null]) {
      const body = { ...course, image, expectedVersion: 1 };
      api.clearCalls();
      expect((await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, body)).status).toBe(200);
      expect(callTo('PUT', `/v1/knowledge/courses/${COURSE}`)?.body).toEqual(body);
    }
    api.clearCalls();
    for (const image of ['TEAM', { kind: 'DRAWING' }, { kind: 'DRAWING', drawing: 'TEAM', variant: 'THIRD' }, { kind: 'UPLOADED', imageId: 'https://example.com/a.png' }, { kind: 'DRAWING', drawing: 'TEAM', imageId: ARTICLE }]) {
      expect((await mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, { ...course, image, expectedVersion: 1 })).status).toBe(422);
    }
    const path = { title: 'Para administrar', description: 'En orden', courseIds: [COURSE], certificate: false, expectedVersion: 1 };
    expect((await mutate(jar, 'PUT', `/api/knowledge/learning-paths/${COURSE}`, { ...path, image: null })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a shape it does not know before it reaches the API, and forwards what the API refuses with its reason', async () => {
    const tooMany = Array.from({ length: 51 }, () => ARTICLE);
    const refused = await Promise.all([
      send(jar, '/api/knowledge/courses'),
      send(jar, '/api/knowledge/courses/ana'),
      mutate(jar, 'POST', '/api/knowledge/courses', course),
      mutate(jar, 'POST', '/api/knowledge/courses', { ...course, productId: PRODUCT, articleIds: tooMany }),
      mutate(jar, 'POST', '/api/knowledge/courses', { ...course, productId: PRODUCT, certificate: 'yes' }),
      mutate(jar, 'PUT', `/api/knowledge/courses/${COURSE}`, course),
      mutate(jar, 'POST', `/api/knowledge/courses/${COURSE}/publish`, {}),
    ]);
    expect(refused.map(({ status }) => status)).toEqual([422, 422, 422, 422, 422, 422, 422]);
    expect(api.calls).toHaveLength(0);
    api.stub('POST', `/v1/knowledge/courses/${COURSE}/publish`, { status: 422, code: 'INVALID_COURSE', field: 'articleIds', reason: 'NONE_PUBLISHED' });
    const response = await mutate(jar, 'POST', `/api/knowledge/courses/${COURSE}/publish`, { expectedVersion: 1 });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'INVALID_COURSE', field: 'articleIds', reason: 'NONE_PUBLISHED' } });
  });
});

describe('the exams of Dojo (ADR-0170 §6)', () => {
  const question = { id: '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06', kind: 'ONE', text: '¿Quién invita?', options: [{ id: ARTICLE, text: 'El administrador', right: true }, { id: PRODUCT, text: 'Cualquiera', right: false }], answer: null, reviewArticleId: null };
  const exam = { expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: true, questions: [question] };

  it.each(['article', 'course'])('reads that of an %s, saves it at the version the agent read, and says who passed it', async (kind) => {
    const [route, path] = [`/api/knowledge/exams/${kind}/${ARTICLE}`, `/v1/knowledge/exams/${kind}/${ARTICLE}`];
    api.stub('GET', path, { status: 200, body: { from: path } });
    expect(await (await send(jar, route)).json()).toEqual({ from: path });
    api.stub('PUT', path, { status: 200, body: { version: 1 } });
    expect(await (await mutate(jar, 'PUT', route, exam)).json()).toEqual({ version: 1 });
    expect(callTo('PUT', path)?.body).toEqual(exam);
    api.stub('GET', `${path}/passes?limit=20&cursor=abc`, { status: 200, body: { total: 0, items: [], nextCursor: null } });
    expect(await (await send(jar, `${route}/passes?limit=20&cursor=abc`)).json()).toEqual({ total: 0, items: [], nextCursor: null });
  });

  it('takes one half written, and whatever number was typed: the API names what is wrong with it', async () => {
    const path = `/v1/knowledge/exams/article/${ARTICLE}`;
    api.stub('PUT', path, { status: 200, body: { version: 2 } });
    const half = { ...exam, expectedVersion: 1, enabled: false, passMark: 0, attemptsPerDay: 400, questions: [{ ...question, kind: 'TRUE_FALSE', text: '', options: [] }] };
    expect((await mutate(jar, 'PUT', `/api/knowledge/exams/article/${ARTICLE}`, half)).status).toBe(200);
    expect(callTo('PUT', path)?.body).toEqual(half);
  });

  it('refuses a shape it does not know before it reaches the API', async () => {
    const route = `/api/knowledge/exams/course/${ARTICLE}`;
    const refused = await Promise.all([
      send(jar, `/api/knowledge/exams/product/${ARTICLE}`),
      send(jar, '/api/knowledge/exams/article/ana'),
      send(jar, `${route}/passes?limit=0`),
      mutate(jar, 'PUT', route, { ...exam, expectedVersion: undefined }),
      mutate(jar, 'PUT', route, { ...exam, passMark: 80.5 }),
      mutate(jar, 'PUT', route, { ...exam, passed: 3 }),
      mutate(jar, 'PUT', route, { ...exam, certificate: undefined }),
      mutate(jar, 'PUT', route, { ...exam, questions: Array.from({ length: 41 }, () => question) }),
      mutate(jar, 'PUT', route, { ...exam, questions: [{ ...question, asked: 3 }] }),
      mutate(jar, 'PUT', route, { ...exam, questions: [{ ...question, options: Array.from({ length: 7 }, () => question.options[0]) }] }),
    ]);
    expect(refused.map(({ status }) => status)).toEqual(Array.from({ length: 10 }, () => 422));
    expect(api.calls).toHaveLength(0);
  });

  it('forwards what the API refuses with the question it is about', async () => {
    const path = `/v1/knowledge/exams/course/${ARTICLE}`;
    api.stub('PUT', path, { status: 422, code: 'INVALID_EXAM', field: 'questions', reason: 'REVIEW', members: { question: 3 } });
    const response = await mutate(jar, 'PUT', `/api/knowledge/exams/course/${ARTICLE}`, exam);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'INVALID_EXAM', field: 'questions', reason: 'REVIEW', question: 3 } });
  });
});

describe('the certificates (ADR-0170 §7)', () => {
  const CERTIFICATE = '6a5b6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
  const [route, path] = [`/api/knowledge/certificates/${CERTIFICATE}/annulment`, `/v1/knowledge/certificates/${CERTIFICATE}/annulment`];

  it('annuls one with its reason, and answers it as it is left', async () => {
    const annulled = { id: CERTIFICATE, issuedAt: '2026-12-24T12:00:00.000Z', annulment: { at: '2026-12-25T12:00:00.000Z', reason: 'No era su cuenta' } };
    api.stub('POST', path, { status: 200, body: annulled });
    const response = await mutate(jar, 'POST', route, { reason: 'No era su cuenta' });
    expect([response.status, await response.json()]).toEqual([200, annulled]);
    expect(callTo('POST', path)?.body).toEqual({ reason: 'No era su cuenta' });
  });

  it('refuses a shape it does not know before it reaches the API, and forwards what the API refuses with its reason', async () => {
    const refused = await Promise.all([
      mutate(jar, 'POST', '/api/knowledge/certificates/ana/annulment', { reason: 'x' }),
      mutate(jar, 'POST', route, {}),
      mutate(jar, 'POST', route, { reason: 'x'.repeat(1201) }),
      mutate(jar, 'POST', route, { reason: 'x', notify: true }),
    ]);
    expect(refused.map(({ status }) => status)).toEqual([422, 422, 422, 422]);
    expect(api.calls).toHaveLength(0);
    api.stub('POST', path, { status: 422, code: 'INVALID_ANNULMENT', field: 'reason', reason: 'REQUIRED' });
    const response = await mutate(jar, 'POST', route, { reason: ' ' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'INVALID_ANNULMENT', field: 'reason', reason: 'REQUIRED' } });
  });
});

describe('the images of the articles (ADR-0170 §1)', () => {
  const ROUTE = `/api/knowledge/products/${PRODUCT}/images`;
  const UPSTREAM = `/v1/knowledge/products/${PRODUCT}/images`;
  const upload = (parts: ReadonlyArray<{ name: string; filename?: string; bytes: Uint8Array<ArrayBuffer> }>): Promise<Response> => {
    const form = new FormData();
    for (const { name, filename, bytes } of parts) form.append(name, new Blob([bytes], { type: 'image/png' }), filename);
    return send(jar, ROUTE, { method: 'POST', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form });
  };

  it('passes one image on with its bytes and type, without its name, and answers its id', async () => {
    const image = { id: ARTICLE, width: 640, height: 480 };
    api.stub('POST', UPSTREAM, { status: 201, body: image });
    const response = await upload([{ name: 'file', filename: 'cliente-acme.png', bytes: new TextEncoder().encode('PNG-BYTES-intact') }]);
    expect([response.status, await response.json()]).toEqual([201, image]);
    const forwarded = String(callTo('POST', UPSTREAM)?.body);
    expect(forwarded).toMatch(/name="file"/);
    expect(forwarded).toMatch(/Content-Type: image\/png\r\n\r\nPNG-BYTES-intact\r\n/);
    expect(forwarded).not.toContain('acme');
  });

  it('refuses what is not one file, and a file over 5 MB, without asking the API', async () => {
    const bytes = new Uint8Array([1]);
    for (const parts of [[{ name: 'other', filename: 'a.png', bytes }], [{ name: 'file', filename: 'a.png', bytes }, { name: 'extra', filename: 'b.png', bytes }]]) {
      const response = await upload(parts);
      expect([response.status, await response.json()]).toMatchObject([422, { data: { code: 'INVALID_ARTICLE_IMAGE' } }]);
    }
    const heavy = await upload([{ name: 'file', filename: 'a.png', bytes: new Uint8Array(5 * 1024 * 1024 + 1) }]);
    expect([heavy.status, await heavy.json()]).toMatchObject([413, { data: { code: 'ARTICLE_IMAGE_TOO_LARGE' } }]);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of the API with its code', async () => {
    api.stub('POST', UPSTREAM, { status: 415, code: 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' });
    const response = await upload([{ name: 'file', filename: 'a.png', bytes: new Uint8Array([1]) }]);
    expect([response.status, await response.json()]).toMatchObject([415, { data: { code: 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' } }]);
  });

  it('shows an image that can neither run nor be sniffed, kept by the browser of the agent only', async () => {
    const bytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0xff]);
    api.stub('GET', `${UPSTREAM}/${ARTICLE}`, { status: 200, body: bytes, contentType: 'image/webp' });
    const response = await send(jar, `${ROUTE}/${ARTICLE}`);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(['content-type', 'x-content-type-options', 'content-security-policy', 'cache-control'].map((name) => [name, response.headers.get(name)]))).toEqual({
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=31536000, immutable',
    });
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  });

  it('forwards an image that is not there, never kept, and refuses an id that is none', async () => {
    api.stub('GET', `${UPSTREAM}/${ARTICLE}`, { status: 404, code: 'ARTICLE_IMAGE_NOT_FOUND' });
    const missing = await send(jar, `${ROUTE}/${ARTICLE}`);
    expect([missing.status, await missing.json()]).toMatchObject([404, { data: { code: 'ARTICLE_IMAGE_NOT_FOUND' } }]);
    expect(missing.headers.get('cache-control') ?? '').not.toContain('immutable');
    expect((await send(jar, `${ROUTE}/menu`)).status).toBe(422);
  });
});

describe('the videos of the articles (ADR-0170 §1)', () => {
  const ROUTE = `/api/knowledge/products/${PRODUCT}/videos`;
  const UPSTREAM = `/v1/knowledge/products/${PRODUCT}/videos`;
  const video = { duration: 90, versions: [{ quality: '720p', width: 1280, height: 720, size: 96 }, { quality: '480p', width: 854, height: 480, size: 64 }] };
  const address = { method: 'PUT', url: 'https://videos.example.test/480p?signature=secret', headers: { 'content-type': 'video/mp4', 'if-none-match': '*' }, expiresAt: '2026-12-25T13:00:00.000Z' };

  it('announces a video, asks where each version goes and says that they were sent; no file passes here', async () => {
    api.stub('POST', UPSTREAM, { status: 201, body: { id: ARTICLE } });
    const started = await mutate(jar, 'POST', ROUTE, video);
    expect([started.status, await started.json()]).toEqual([201, { id: ARTICLE }]);
    expect(callTo('POST', UPSTREAM)?.body).toEqual(video);
    // The same picture with the sound of another language (ADR-0179 §6).
    expect((await mutate(jar, 'POST', ROUTE, { ...video, pictureOf: PRODUCT })).status).toBe(201);
    expect(api.calls.at(-1)?.body).toEqual({ ...video, pictureOf: PRODUCT });

    api.stub('POST', `${UPSTREAM}/${ARTICLE}/uploads`, { status: 200, body: address });
    const upload = await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/uploads`, { quality: '480p' });
    expect([upload.status, upload.headers.get('cache-control'), await upload.json()]).toEqual([200, 'no-store', address]);
    expect(callTo('POST', `${UPSTREAM}/${ARTICLE}/uploads`)?.body).toEqual({ quality: '480p' });

    api.stub('POST', `${UPSTREAM}/${ARTICLE}/completion`, { status: 204 });
    expect((await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/completion`)).status).toBe(204);
    expect(callTo('POST', `${UPSTREAM}/${ARTICLE}/completion`)).toBeDefined();
  });

  it('says where to watch one, in an answer nobody keeps', async () => {
    const watched = { id: ARTICLE, duration: 90, versions: [{ ...video.versions[0], address: { ...address, method: 'GET', headers: {} } }] };
    api.stub('GET', `${UPSTREAM}/${ARTICLE}`, { status: 200, body: watched });
    const response = await send(jar, `${ROUTE}/${ARTICLE}`);
    expect([response.status, response.headers.get('cache-control'), await response.json()]).toEqual([200, 'no-store', watched]);
  });

  it('refuses a shape it does not know before it reaches the API', async () => {
    const [version] = video.versions;
    const bodies = [{}, { ...video, name: 'cliente.mp4' }, { ...video, pictureOf: 'v1' }, { ...video, duration: 0 }, { ...video, duration: 1.5 }, { ...video, versions: [] }, { ...video, versions: [version, version, version, version] }, { ...video, versions: [{ ...version, quality: '4K' }] }, { ...video, versions: [{ ...version, size: 0 }] }, { ...video, versions: [{ ...version, name: 'x' }] }];
    for (const body of bodies) expect((await mutate(jar, 'POST', ROUTE, body)).status).toBe(422);
    for (const body of [{}, { quality: 'AUTO' }, { quality: '480p', size: 1 }]) expect((await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/uploads`, body)).status).toBe(422);
    expect((await mutate(jar, 'POST', `${ROUTE}/last/completion`)).status).toBe(422);
    expect((await send(jar, `${ROUTE}/last`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards why the API refused one, with its field and its reason', async () => {
    api.stub('POST', UPSTREAM, { status: 422, code: 'INVALID_ARTICLE_VIDEO', field: 'duration', reason: 'TOO_LONG' });
    const response = await mutate(jar, 'POST', ROUTE, video);
    expect([response.status, await response.json()]).toMatchObject([422, { data: { code: 'INVALID_ARTICLE_VIDEO', field: 'duration', reason: 'TOO_LONG' } }]);
    api.stub('GET', `${UPSTREAM}/${ARTICLE}`, { status: 404, code: 'ARTICLE_VIDEO_NOT_FOUND' });
    expect((await send(jar, `${ROUTE}/${ARTICLE}`)).status).toBe(404);
  });

  // ADR-0179 §5
  it('takes the subtitles of one, and hands them back', async () => {
    const CAPTIONS = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
    const cues = [{ start: 0, end: 1500, text: 'Hola' }];
    const head = { id: CAPTIONS, videoId: ARTICLE, lines: 1 };
    api.stub('POST', `${UPSTREAM}/${ARTICLE}/captions`, { status: 201, body: head });
    const added = await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/captions`, { cues });
    expect([added.status, await added.json()]).toEqual([201, head]);
    expect(callTo('POST', `${UPSTREAM}/${ARTICLE}/captions`)?.body).toEqual({ cues });

    api.stub('GET', `${UPSTREAM}/${ARTICLE}/captions/${CAPTIONS}`, { status: 200, body: { cues } });
    const read = await send(jar, `${ROUTE}/${ARTICLE}/captions/${CAPTIONS}`);
    expect([read.status, await read.json()]).toEqual([200, { cues }]);
  });

  it('refuses subtitles of a shape it does not know, and forwards why the API refused some', async () => {
    const [cue] = [{ start: 0, end: 1500, text: 'Hola' }];
    for (const body of [{}, { cues: [{ ...cue, start: '0' }] }, { cues: [{ ...cue, speaker: 'Ana' }] }, { cues: [cue], name: 'x.srt' }]) {
      expect((await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/captions`, body)).status).toBe(422);
    }
    expect((await send(jar, `${ROUTE}/${ARTICLE}/captions/last`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
    api.stub('POST', `${UPSTREAM}/${ARTICLE}/captions`, { status: 422, code: 'INVALID_ARTICLE_CAPTIONS', reason: 'AFTER_THE_VIDEO' });
    const refused = await mutate(jar, 'POST', `${ROUTE}/${ARTICLE}/captions`, { cues: [cue] });
    expect([refused.status, await refused.json()]).toMatchObject([422, { data: { code: 'INVALID_ARTICLE_CAPTIONS', reason: 'AFTER_THE_VIDEO' } }]);
  });

  it('has a service write the subtitles, says how they are going and cancels them (ADR-0179 §7)', async () => {
    const [bff, upstream] = [`${ROUTE}/${ARTICLE}/caption-generation`, `${UPSTREAM}/${ARTICLE}/caption-generation`];
    const generation = { status: 'WRITING', language: 'es', captions: null, reason: null };
    api.stub('POST', upstream, { status: 202, body: generation });
    const asked = await mutate(jar, 'POST', bff, { language: 'es' });
    expect([asked.status, await asked.json(), callTo('POST', upstream)?.body]).toEqual([202, generation, { language: 'es' }]);
    api.stub('GET', upstream, { status: 200, body: { generation } });
    expect(await (await send(jar, bff)).json()).toEqual({ generation });
    api.stub('DELETE', upstream, { status: 204 });
    expect((await mutate(jar, 'DELETE', bff)).status).toBe(204);
    api.clearCalls();
    for (const body of [{}, { language: 'fr' }, { language: 'es', name: 'x' }]) expect((await mutate(jar, 'POST', bff, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
    api.stub('POST', upstream, { status: 409, code: 'CAPTION_GENERATOR_NOT_CONFIGURED' });
    const refused = await mutate(jar, 'POST', bff, { language: 'es' });
    expect([refused.status, await refused.json()]).toMatchObject([409, { data: { code: 'CAPTION_GENERATOR_NOT_CONFIGURED' } }]);
  });
});

describe('the paths of courses of Dojo (ADR-0177 §3)', () => {
  const PATH = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
  const COURSE = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
  const path = { title: 'Para administrar', description: 'En orden', courseIds: [COURSE], certificate: true, language: 'es', translations: [{ language: 'en', title: 'To manage', description: 'In order' }] };
  const BFF = '/api/knowledge/learning-paths';
  const API = '/v1/knowledge/learning-paths';

  it('lists those of a product, reads one and who completed it', async () => {
    for (const [route, of] of [[`${BFF}?productId=${PRODUCT}`, `${API}?productId=${PRODUCT}`], [`${BFF}/${PATH}`, `${API}/${PATH}`], [`${BFF}/${PATH}/completions?limit=20`, `${API}/${PATH}/completions?limit=20`]] as const) {
      api.stub('GET', of, { status: 200, body: { from: of } });
      expect(await (await send(jar, route)).json()).toEqual({ from: of });
    }
  });

  it('creates one, saves it at the version the agent read, and publishes, archives and restores it', async () => {
    api.stub('POST', API, { status: 201, body: { id: PATH, version: 1 } });
    const created = await mutate(jar, 'POST', BFF, { ...path, productId: PRODUCT });
    expect([created.status, await created.json()]).toEqual([200, { id: PATH, version: 1 }]);
    expect(callTo('POST', API)?.body).toEqual({ ...path, productId: PRODUCT });
    api.stub('PUT', `${API}/${PATH}`, { status: 200, body: { version: 2 } });
    expect(await (await mutate(jar, 'PUT', `${BFF}/${PATH}`, { ...path, expectedVersion: 1 })).json()).toEqual({ version: 2 });
    expect(callTo('PUT', `${API}/${PATH}`)?.body).toEqual({ ...path, expectedVersion: 1 });
    for (const action of ['publish', 'archive', 'restore']) {
      api.stub('POST', `${API}/${PATH}/${action}`, { status: 200, body: { version: 3 } });
      expect(await (await mutate(jar, 'POST', `${BFF}/${PATH}/${action}`, { expectedVersion: 2 })).json()).toEqual({ version: 3 });
      expect(callTo('POST', `${API}/${PATH}/${action}`)?.body).toEqual({ expectedVersion: 2 });
    }
  });

  it('refuses a shape it does not know before it reaches the API', async () => {
    for (const body of [{ ...path, courseIds: Array.from({ length: 21 }, () => COURSE) }, { ...path, articleIds: [] }, { ...path, courseIds: ['one'] }]) {
      expect((await mutate(jar, 'PUT', `${BFF}/${PATH}`, { ...body, expectedVersion: 1 })).status).toBe(422);
    }
    expect((await send(jar, BFF)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
