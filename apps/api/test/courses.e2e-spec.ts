import { academyCourseSchema, academySchema, academySectionSchema, articleCompletionSchema, articleImageSchema, articleSavedSchema, completerListSchema, customerArticleSchema, foundArticleListSchema, courseCreatedSchema, courseListSchema, courseSavedSchema, courseSchema, readerDataListSchema } from '@tasuke/contracts';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { academyWorld } from './support/academy-world.js';
import { expectOk } from './support/result.js';
import { UNKNOWN, admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** ADR-0170 §5, §9, §10 through the real app: an editor puts a course together, and customers go through it, each with their own progress. */
describe('the courses of a product (ADR-0170 §5)', () => {
  const { w, people, drafted, published } = academyWorld();
  let { editor, boss, topicId } = people();
  beforeEach(() => void ({ editor, boss, topicId } = people()));

  const COURSES = '/v1/knowledge/courses';
  const post = (path: string, body: object, who = editor) => w.as(w.http.post(path), who).send(body);
  const get = (path: string, who: Headers) => w.as(w.http.get(path), who);
  const created = async (articleIds: readonly string[], overrides: object = {}) => courseCreatedSchema.strict().parse((await post(COURSES, { productId: w.productA, title: 'Primeros pasos', description: 'Para empezar', articleIds, certificate: false, ...overrides }).expect(201)).body);
  const saved = async (path: string, body: object) => courseSavedSchema.strict().parse((await post(path, body).expect(200)).body).version;
  const publishedCourse = async (articleIds: readonly string[], overrides: object = {}): Promise<string> => {
    const { id, version } = await created(articleIds, overrides);
    await saved(`${COURSES}/${id}/publish`, { expectedVersion: version });
    return id;
  };
  const complete = (who: Headers, articleId: string, number = 1) => w.as(w.http.put(`/v1/me/articles/${articleId}/completion`), who).send({ number });
  const completed = async (who: Headers, articleId: string, number = 1) => articleCompletionSchema.strict().parse((await complete(who, articleId, number).expect(200)).body);
  const academyOf = async (who: Headers) => academySchema.strict().parse((await get('/v1/me/academy', who).expect(200)).body);
  const coursesOf = async (who: Headers) => (await academyOf(who)).courses;
  const askCourse = (who: Headers, id: string) => get(`/v1/me/courses/${id}`, who);
  const courseOf = async (who: Headers, id: string) => academyCourseSchema.strict().parse((await askCourse(who, id).expect(200)).body);
  const completers = async (path: string, who = editor) => completerListSchema.strict().parse((await get(`${path}/completions`, who).expect(200)).body);

  it('guides a customer through articles that are completed once, and says how far they are wherever an article is listed', async () => {
    const [enter, keys, later] = [await published({ title: 'Entrar' }), await published(), await drafted({ title: 'Próximamente' })];
    const customer = await w.customer();
    const { id, version } = await created([keys, later, enter], { description: '' });
    expect(await coursesOf(customer)).toEqual([]);
    await askCourse(customer, id).expect(404);
    expect(w.problem(await post(`${COURSES}/${id}/publish`, { expectedVersion: version }).expect(422))).toMatchObject({ code: 'INVALID_COURSE', field: 'description', reason: 'REQUIRED' });
    const content = { title: 'Primeros pasos', description: 'Para empezar', articleIds: [keys, later, enter], certificate: false };
    const changed = courseSavedSchema.parse((await w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion: version, ...content }).expect(200)).body).version;
    expect(w.problem(await w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion: version, ...content }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    const shown = await saved(`${COURSES}/${id}/publish`, { expectedVersion: changed });

    const summary = { id, title: 'Primeros pasos', description: 'Para empezar', audience: null, image: null, language: 'es', articleCount: 2, minutes: 2, completedCount: 0, finishedAt: null, exam: null, givesCertificate: false };
    expect(await coursesOf(customer)).toEqual([summary]);
    expect((await courseOf(customer, id)).articles.map((article) => [article.title, article.completion])).toEqual([['Cambiar la clave', null], ['Entrar', null]]);

    const first = await completed(customer, keys);
    expect(first.updated).toBe(false);
    w.clock.advance({ minutes: 1 });
    expect(await completed(customer, keys)).toEqual(first);
    expect(await coursesOf(customer)).toEqual([{ ...summary, completedCount: 1 }]);
    expect((await academyOf(customer)).current).toEqual(await courseOf(customer, id)); // the one they go on with, whole
    const listed = [
      (await courseOf(customer, id)).articles,
      academySectionSchema.parse((await get(`/v1/me/academy/sections/${topicId}`, customer).expect(200)).body).articles,
      foundArticleListSchema.strict().parse((await w.as(w.http.post('/v1/me/article-search'), customer).send({ q: 'tu perfil' }).expect(200)).body).items,
    ];
    for (const articles of listed) expect(Object.fromEntries(articles.map((article) => [article.id, article.completion]))).toEqual({ [enter]: null, [keys]: first });
    expect(customerArticleSchema.strict().parse((await get(`/v1/me/articles/${keys}`, customer).expect(200)).body)).toMatchObject({ number: 1, completion: first });

    const { completedAt: finishedAt } = await completed(customer, enter);
    expect(await courseOf(customer, id)).toMatchObject({ completedCount: 2, finishedAt });
    expect((await academyOf(customer)).current).toBeNull();

    // What is added to it later is for whoever did not finish it: this customer keeps it finished, with what they completed.
    await post(`/v1/knowledge/articles/${later}/publish`, { expectedVersion: 1 }).expect(200);
    expect(await coursesOf(customer)).toEqual([{ ...summary, completedCount: 2, finishedAt }]);
    expect(await coursesOf(await w.customer({ sub: 'new-1', email: 'new@example.test' }))).toEqual([{ ...summary, articleCount: 3, minutes: 3 }]);

    await saved(`${COURSES}/${id}/archive`, { expectedVersion: shown });
    expect(await coursesOf(customer)).toEqual([]);
    await askCourse(customer, id).expect(404);
    expect(courseListSchema.strict().parse((await get(`${COURSES}?productId=${w.productA}`, editor).expect(200)).body).items).toEqual([
      { id, status: 'ARCHIVED', title: 'Primeros pasos', languages: ['es'], articleIds: [keys, later, enter], minutes: 3, certificate: false, image: null, exam: null, finishers: 1, updatedAt: expect.any(String) as unknown, updatedBy: { agentId: expect.any(String) as unknown, displayName: 'Edith Editor' } },
    ]);
  });

  it('is told of in the language of the customer once its title and its description are both there (ADR-0172 §5)', async () => {
    const enter = await published({ title: 'Entrar' });
    const id = await publishedCourse([enter]);
    const customer = await w.customer();
    const content = { title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter], certificate: false };
    const change = (expectedVersion: number, translations?: readonly object[]) => w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion, ...content, translations });
    const told = async (language: string) => {
      const [home, whole] = await Promise.all([get('/v1/me/academy', customer).query({ language }).expect(200), get(`/v1/me/courses/${id}`, customer).query({ language }).expect(200)]);
      const [academy, course] = [academySchema.strict().parse(home.body), academyCourseSchema.strict().parse(whole.body)];
      expect([academy.courses[0]?.title, academy.current?.language]).toEqual([course.title, course.language]);
      return [course.title, course.description, course.language];
    };
    const languages = async () => courseListSchema.strict().parse((await get(COURSES, editor).query({ productId: w.productA }).expect(200)).body).items.map((item) => item.languages);

    await change(2, [{ language: 'en', title: 'First steps', description: '' }]).expect(200);
    expect([await told('en'), await languages()]).toEqual([['Primeros pasos', 'Para empezar', 'es'], [['es']]]);
    await change(3, [{ language: 'en', title: 'First steps', description: 'To begin' }]).expect(200);
    await change(4).expect(200); // who does not know of the languages leaves them
    expect([await told('en'), await told('es'), await languages()]).toEqual([['First steps', 'To begin', 'en'], ['Primeros pasos', 'Para empezar', 'es'], [['es', 'en']]]);
    expect(courseSchema.strict().parse((await get(`${COURSES}/${id}`, editor).expect(200)).body)).toMatchObject({ language: 'es', translations: [{ language: 'en', title: 'First steps', description: 'To begin' }] });
    expect((await change(4, [{ language: 'es', title: 'Otra vez', description: 'x' }]).expect(422)).body).toMatchObject({ code: 'INVALID_COURSE', field: 'translations', reason: 'INVALID' });
  });

  it('says who it is for, keeps it for whoever does not name it, and says it in the language of its title or not at all (ADR-0178 §2)', async () => {
    const enter = await published({ title: 'Entrar' });
    const id = await publishedCourse([enter], { audience: 'Para quien trabaja en terreno' });
    const [customer, english] = [await w.customer(), { language: 'en', title: 'First steps', description: 'To begin' }];
    const content = { title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter], certificate: false };
    const change = (expectedVersion: number, extra: object = {}) => w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion, ...content, ...extra });
    const told = async (language: string) => academyCourseSchema.strict().parse((await get(`/v1/me/courses/${id}`, customer).query({ language }).expect(200)).body).audience;
    await change(2, { translations: [english] }).expect(200);
    expect([await told('es'), await told('en'), (await coursesOf(customer))[0]?.audience]).toEqual(['Para quien trabaja en terreno', null, 'Para quien trabaja en terreno']);
    await change(3, { translations: [{ ...english, audience: 'For site crews' }] }).expect(200);
    await change(4).expect(200); // the same content is no new version
    expect([await told('es'), await told('en')]).toEqual(['Para quien trabaja en terreno', 'For site crews']);
    expect((await change(4, { audience: 'Uno\nDos' }).expect(422)).body).toMatchObject({ code: 'INVALID_COURSE', field: 'audience', reason: 'INVALID' });
    await change(4, { audience: '' }).expect(200);
    expect(courseSchema.strict().parse((await get(`${COURSES}/${id}`, editor).expect(200)).body)).toMatchObject({ audience: '', translations: [{ ...english, audience: 'For site crews' }] });
  });

  it('shows the image that was chosen for it, a drawing or one that was uploaded, and keeps it for whoever does not name it (ADR-0182 §2)', async () => {
    const bytes = await sharp({ create: { width: 32, height: 18, channels: 3, background: '#3355aa' } }).png().toBuffer();
    const upload = async () => articleImageSchema.parse((await w.as(w.http.post(`/v1/knowledge/products/${w.productA}/images`), editor).attach('file', bytes, 'a.png').expect(201)).body).id;
    const [enter, shown, past] = [await published({ title: 'Entrar' }), await upload(), await upload()];
    const id = await publishedCourse([enter], { image: { kind: 'DRAWING', drawing: 'CHART' } });
    const customer = await w.customer();
    const content = { title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter], certificate: false };
    const change = (expectedVersion: number, extra: object = {}) => w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion, ...content, ...extra });
    const told = async () => [(await courseOf(customer, id)).image, (await coursesOf(customer))[0]?.image, courseSchema.strict().parse((await get(`${COURSES}/${id}`, editor).expect(200)).body).image];
    const see = (imageId: string, who = customer) => get(`/v1/me/courses/${id}/images/${imageId}`, who);
    expect(await told()).toEqual(Array(3).fill({ kind: 'DRAWING', drawing: 'CHART', variant: 'FIRST' }));
    await see(shown).expect(404);
    await change(2, { image: { kind: 'UPLOADED', imageId: past } }).expect(200);
    await change(3, { image: { kind: 'UPLOADED', imageId: shown } }).expect(200);
    await change(4, { title: 'Otro título' }).expect(200);
    expect(await told()).toEqual(Array(3).fill({ kind: 'UPLOADED', imageId: shown }));
    expect((await see(shown).expect(200)).headers).toMatchObject({ 'content-type': 'image/webp', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable' });
    for (const imageId of [past, UNKNOWN, 'nada']) expect(w.problem(await see(imageId).expect(404)).code).toBe('ARTICLE_IMAGE_NOT_FOUND');
    await see(shown, await w.customer({}, w.productB, 'B')).expect(404);
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Mi cuenta');
    const member = await w.groupCustomer(group);
    await see(shown, member).expect(200);
    expect((await change(5, { image: { kind: 'UPLOADED', imageId: UNKNOWN } }).expect(422)).body).toMatchObject({ code: 'INVALID_COURSE', field: 'image', reason: 'IMAGE_NOT_FOUND' });
    for (const image of [{ kind: 'DRAWING', drawing: 'WHALE' }, { kind: 'DRAWING', drawing: 'CHART', variant: 'THIRD' }]) await change(5, { image }).expect(422);
    await change(5, { image: { kind: 'DRAWING', drawing: 'CONSTRUCTION_CRANE', variant: 'SECOND' } }).expect(200);
    expect(await told()).toEqual(Array(3).fill({ kind: 'DRAWING', drawing: 'CONSTRUCTION_CRANE', variant: 'SECOND' }));
    await change(6, { image: null }).expect(200);
    expect(await told()).toEqual([null, null, null]);
    await change(7, { image: { kind: 'UPLOADED', imageId: shown } }).expect(200);
    await saved(`${COURSES}/${id}/archive`, { expectedVersion: 8 });
    for (const who of [customer, member]) await see(shown, who).expect(404);
  });

  it('takes sections, keeps them for whoever does not name them, and tells the customer how much of each they did (ADR-0177 §2)', async () => {
    const [enter, keys] = [await published({ title: 'Entrar' }), await published()];
    const sections = [{ title: 'Para entrar', translations: [], articleIds: [enter] }, { title: 'Tu clave', translations: [], articleIds: [keys] }];
    const id = await publishedCourse([enter, keys], { sections });
    const content = { title: 'Primeros pasos', description: 'Para empezar', certificate: false };
    const change = (expectedVersion: number, extra: object) => w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion, ...content, ...extra });
    await change(2, { articleIds: [enter, keys] }).expect(200);
    expect(w.problem(await change(2, { articleIds: [keys, enter] }).expect(422))).toMatchObject({ code: 'INVALID_COURSE', field: 'sections', reason: 'NEEDED' });
    expect(courseSchema.strict().parse((await get(`${COURSES}/${id}`, editor).expect(200)).body).sections).toEqual(sections);
    const customer = await w.customer();
    await completed(customer, enter);
    expect((await courseOf(customer, id)).sections).toEqual([
      { title: 'Para entrar', language: 'es', articleIds: [enter], minutes: 1, completedCount: 1 },
      { title: 'Tu clave', language: 'es', articleIds: [keys], minutes: 1, completedCount: 0 },
    ]);
  });

  it('says in the list whether each one ends with an exam that is on, and gives a certificate (ADR-0170 §6, §7)', async () => {
    const keys = await published();
    const id = await publishedCourse([keys], { certificate: true });
    const listed = async () => courseListSchema.strict().parse((await get(`${COURSES}?productId=${w.productA}`, editor).expect(200)).body).items;
    expect(await listed()).toMatchObject([{ id, certificate: true, exam: null }]);
    const question = { id: '00000000-0000-7000-8000-0000000000f1', kind: 'TRUE_FALSE', text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: keys };
    await w.as(w.http.put(`/v1/knowledge/exams/course/${id}`), editor).send({ expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }).expect(200);
    expect(await listed()).toMatchObject([{ id, certificate: true, exam: { questionCount: 1 } }]);
  });

  it('keeps what somebody completed when an article changes, and tells them only when it matters', async () => {
    const id = await published();
    const customer = await w.customer();
    const first = await completed(customer, id, 999_999); // more publications than it has: the one it has
    const publishes = async (expectedVersion: number, text: string, extra: object = {}): Promise<number> => {
      const draft = { title: 'Cambiar la clave', summary: 'Los pasos', text, topicIds: [topicId], language: 'es' };
      const { version } = articleSavedSchema.parse((await w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), editor).send({ ...draft, expectedVersion }).expect(200)).body);
      return articleSavedSchema.parse((await post(`/v1/knowledge/articles/${id}/publish`, { expectedVersion: version, ...extra }).expect(200)).body).version;
    };
    const read = async () => customerArticleSchema.parse((await get(`/v1/me/articles/${id}`, customer).expect(200)).body);
    w.clock.advance({ minutes: 1 });
    const version = await publishes(2, 'Con una tilde de más');
    expect(await read()).toMatchObject({ number: 2, completion: first });
    await publishes(version, 'Ahora con dos pasos', { changeMatters: true });
    expect(await read()).toMatchObject({ number: 3, completion: { ...first, updated: true } });
    const again = await completed(customer, id, 3);
    expect(again.updated).toBe(false);
    expect(Date.parse(again.completedAt)).toBeGreaterThan(Date.parse(first.completedAt));
    expect(await completers(`/v1/knowledge/articles/${id}`)).toMatchObject({ total: 1, items: [{ completedAt: again.completedAt }] });
  });

  it('keeps one progress of each person, however many tabs complete articles at once', async () => {
    const articleIds = [await published({ title: 'Entrar' }), await published({ title: 'Tu perfil' }), await published({ title: 'Cobros' })];
    const id = await publishedCourse(articleIds);
    for (const sub of ['ana', 'bea', 'cris', 'dani', 'eli']) {
      const customer = await w.customer({ sub, email: `${sub}@example.test` });
      for (const answer of await Promise.all([...articleIds, ...articleIds].map((articleId) => complete(customer, articleId)))) expect(answer.status).toBe(200);
      expect(await courseOf(customer, id)).toMatchObject({ completedCount: 3, finishedAt: expect.any(String) as unknown });
    }
    const kept = await w.connection.collection<{ articles: unknown[]; courses: unknown[] }>('learning_progress').find({}).toArray();
    expect(kept.map(({ articles, courses }) => [articles.length, courses.length])).toEqual(Array(5).fill([3, 1]));
  });

  it('is finished by whoever had completed all that is left in it, when an article leaves it or is archived', async () => {
    const [enter, keys, invite] = [await published({ title: 'Entrar' }), await published(), await published({ title: 'Invitar a alguien' })];
    const customer = await w.customer();
    const { id, version } = await created([enter, keys, invite]);
    const shown = await saved(`${COURSES}/${id}/publish`, { expectedVersion: version });
    await completed(customer, enter);
    await w.as(w.http.put(`${COURSES}/${id}`), editor).send({ expectedVersion: shown, title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter, keys], certificate: false }).expect(200);
    await w.dispatcher.drain();
    expect(await courseOf(customer, id)).toMatchObject({ completedCount: 1, finishedAt: null });
    await post(`/v1/knowledge/articles/${keys}/archive`, { expectedVersion: 2 }).expect(200);
    await w.dispatcher.drain();
    expect(await courseOf(customer, id)).toMatchObject({ completedCount: 1, finishedAt: expect.any(String) as unknown, articles: [{ id: enter }] });
    expect((await completers(`${COURSES}/${id}`)).total).toBe(1);
  });

  it('is put together only by the editors of its product, with articles of it', async () => {
    const id = await published();
    const course = await publishedCourse([id]);
    expect(courseSchema.strict().parse((await get(`${COURSES}/${course}`, boss).expect(200)).body)).toMatchObject({ status: 'PUBLISHED', version: 2, articleIds: [id] });
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) {
      expect(w.problem(await get(`${COURSES}?productId=${w.productA}`, outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await post(COURSES, { productId: w.productA, title: 'Otra', description: '', articleIds: [], certificate: false }, outsider).expect(403);
      for (const asked of [`${COURSES}/${course}`, `${COURSES}/${course}/completions`]) expect(w.problem(await get(asked, outsider).expect(404)).code).toBe('COURSE_NOT_FOUND');
      expect(w.problem(await post(`${COURSES}/${course}/archive`, { expectedVersion: 2 }, outsider).expect(404)).code).toBe('COURSE_NOT_FOUND');
      await get(`/v1/knowledge/articles/${id}/completions`, outsider).expect(outsider.Authorization === w.agent(w.ada).Authorization ? 403 : 404);
    }
    for (const who of [await w.customer(), w.service(w.serviceKeyA)]) for (const asked of [`${COURSES}?productId=${w.productA}`, `${COURSES}/${course}`, `${COURSES}/${course}/completions`]) await get(asked, who).expect(401);
    expect(w.problem(await post(COURSES, { productId: w.productA, title: 'Otra', description: '', articleIds: [UNKNOWN], certificate: false }).expect(422))).toMatchObject({ code: 'INVALID_COURSE', field: 'articleIds', reason: 'INVALID' });
    await post(COURSES, { productId: w.productA, title: 'Otra', description: '', articleIds: [], certificate: false, secret: true }).expect(422);
    await get(`${COURSES}/${course}/completions?cursor=nada`, editor).expect(422);
  });

  it('is gone through only by the customers of its product, or of a group that has it', async () => {
    const id = await published();
    const course = await publishedCourse([id]);
    const group = await w.group();
    const alias = await w.groupAlias(group, w.productA, 'Mi cuenta');
    const member = await w.groupCustomer(group);
    expect((await coursesOf(member)).map((one) => one.id)).toEqual([course]); // the article is of a topic no alias leads to (§8)
    expect(alias.aliasId).toBeTruthy();
    await completed(member, id);
    expect(await courseOf(member, course)).toMatchObject({ completedCount: 1, finishedAt: expect.any(String) as unknown });

    const foreigner = await w.customer({}, w.productB, 'B');
    expect(await coursesOf(foreigner)).toEqual([]);
    for (const hidden of [course, UNKNOWN, 'nada']) expect(w.problem(await askCourse(foreigner, hidden).expect(404)).code).toBe('COURSE_NOT_FOUND');
    for (const hidden of [id, UNKNOWN, 'nada']) expect(w.problem(await complete(foreigner, hidden).expect(404)).code).toBe('ARTICLE_NOT_FOUND');
    for (const wrong of [{}, { number: 0 }, { number: 1, secret: true }]) await w.as(w.http.put(`/v1/me/articles/${id}/completion`), await w.customer()).send(wrong).expect(422);
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await askCourse(who, course).expect(401);
      await complete(who, id).expect(401);
    }
    expect(await w.count('learning_progress')).toBe(1);
  });

  it('tells its editors who completed what, by name, and keeps it of each person until it is erased, in no event', async () => {
    const id = await published();
    const course = await publishedCourse([id]);
    const [ana, bruno] = [await w.customer({ sub: 'ana-1', name: 'Ana Ruiz', email: 'ana@example.test' }), await w.customer({ sub: 'bruno-1', name: 'Bruno Paz', email: 'bruno@example.test' })];
    await completed(ana, id);
    w.clock.advance({ minutes: 1 });
    await completed(bruno, id);
    for (const [asked, who] of [[`/v1/knowledge/articles/${id}`, editor], [`${COURSES}/${course}`, boss]] as const) {
      const list = await completers(asked, who);
      expect(list).toMatchObject({ total: 2, items: [{ name: 'Bruno Paz', company: null }, { name: 'Ana Ruiz', company: null }], nextCursor: null });
      expect(JSON.stringify(list)).not.toContain('example.test');
    }
    const page = completerListSchema.parse((await get(`${COURSES}/${course}/completions?limit=1`, editor).expect(200)).body);
    expect(page).toMatchObject({ total: 2, items: [{ name: 'Bruno Paz' }] });
    expect(completerListSchema.parse((await get(`${COURSES}/${course}/completions?limit=1&cursor=${page.nextCursor ?? ''}`, editor).expect(200)).body)).toMatchObject({ total: 2, items: [{ name: 'Ana Ruiz' }], nextCursor: null });

    const contactId = (await completers(`${COURSES}/${course}`)).items[1]?.contactId ?? '';
    const kept = async () => readerDataListSchema.strict().parse((await get(`/v1/knowledge/readers/${contactId}`, boss).expect(200)).body).items;
    expect(await kept()).toEqual([{ productId: w.productA, readings: 0, completed: 1, passed: 0, attempts: 0, certificates: 0 }]);
    await w.as(w.http.delete(`/v1/knowledge/products/${w.productA}/readers/${contactId}`), boss).expect(204);
    expect(await kept()).toEqual([]);
    expect(await courseOf(ana, course)).toMatchObject({ completedCount: 0, finishedAt: null });
    expect((await completers(`${COURSES}/${course}`)).items.map(({ name }) => name)).toEqual(['Bruno Paz']);

    await w.dispatcher.drain();
    expect(await w.connection.collection('outbox').countDocuments({ type: /complet|finish|progress/ })).toBe(0);
    const audited = await w.connection.collection('audit_entries').find({ eventType: /^knowledge\.(course|reader)/ }, { sort: { occurredAt: 1, aggregateVersion: 1 } }).toArray();
    expect(audited.map(({ eventType, facts }) => ({ eventType: eventType as string, facts: facts as unknown }))).toEqual([
      { eventType: 'knowledge.course-created', facts: { productId: w.productA, courseId: course } },
      { eventType: 'knowledge.course-published', facts: { productId: w.productA, courseId: course } },
      { eventType: 'knowledge.reader-erased', facts: { productId: w.productA, contactId } },
    ]);
    for (const collection of ['audit_entries', 'outbox']) expect(JSON.stringify(await w.connection.collection(collection).find({}).toArray())).not.toContain('Primeros pasos');
  });

  it('goes with its product when it is deleted, and what everybody completed with it', async () => {
    const id = await published();
    await publishedCourse([id]);
    await completed(await w.customer(), id);
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true })); // who may delete a product (ADR-0115)
    const root = w.agent(w.root);
    await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), root).expect(204);
    expect((await get(`/v1/products/${w.productA}/usages`, root).expect(200)).body).toMatchObject({ toDelete: { articles: 1, courses: 1 } });
    await w.as(w.http.delete(`/v1/products/${w.productA}`), root).expect(204);
    expect([await w.count('courses'), await w.count('learning_progress')]).toEqual([0, 0]);
  });

  it('puts who completed an article in the contacts of the product', async () => {
    const id = await published();
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Mi cuenta');
    await completed(await w.groupCustomer(group, { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' }), id);
    const [gina] = await w.connection.collection('contacts').find({ 'pii.email': 'gina@example.test' }).toArray();
    expect((gina?.['knownInProductIds'] as never[]).map((productId) => fromBinary(productId))).toEqual([w.productA]);
  });
});
