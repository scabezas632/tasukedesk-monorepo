import { academyCourseSchema, academySchema, articleCompletionSchema, completerListSchema, customerArticleSchema, customerExamSchema, examSavedSchema, examSchema, courseCreatedSchema, readerDataListSchema } from '@tasuke/contracts';
import type { SaveExamRequest } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { academyWorld } from './support/academy-world.js';
import { expectOk } from './support/result.js';
import { UNKNOWN, admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

type Content = Omit<SaveExamRequest, 'expectedVersion'>;
type Question = Content['questions'][number];

/** ADR-0170 §5, §6, §9, §10 through the real app: an editor writes the exam of an article or of a course, and customers take it. */
describe('the exam of an article or of a course (ADR-0170 §6)', () => {
  const { w, people, drafted, published, leavesNoTrace } = academyWorld();
  let { editor, boss } = people();
  beforeEach(() => void ({ editor, boss } = people()));

  const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
  const [Q1, Q2, PLAN, PHOTO] = [id('c1'), id('c2'), id('d1'), id('d2')];
  const choice = (overrides: Partial<Question> = {}): Question => ({
    id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: PLAN, text: 'El plano', right: true }, { id: PHOTO, text: 'La foto', right: false }], answer: null, reviewArticleId: null, ...overrides,
  });
  const statement = (overrides: Partial<Question> = {}): Question => ({ id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId: null, ...overrides });
  const content = (overrides: Partial<Content> = {}): Content => ({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [choice(), statement()], ...overrides });

  const get = (path: string, who: Headers) => w.as(w.http.get(path), who);
  const ofEditors = (kind: 'article' | 'course', examId: string): string => `/v1/knowledge/exams/${kind}/${examId}`;
  const put = (path: string, expectedVersion: number, body: object, who = editor) => w.as(w.http.put(path), who).send({ ...body, expectedVersion });
  const written = async (path: string, who = editor) => examSchema.strict().parse((await get(path, who).expect(200)).body);
  const saved = async (path: string, body: Content, expectedVersion = 0) => examSavedSchema.strict().parse((await put(path, expectedVersion, body).expect(200)).body).version;
  const examined = async (overrides: Partial<Content> = {}, article: object = {}): Promise<string> => {
    const articleId = await published(article);
    await saved(ofEditors('article', articleId), content(overrides));
    return articleId;
  };
  const publishedCourse = async (articleIds: readonly string[]): Promise<string> => {
    const { id: courseId } = courseCreatedSchema.parse((await w.as(w.http.post('/v1/knowledge/courses'), editor).send({ productId: w.productA, title: 'Primeros pasos', description: 'Para empezar', articleIds, certificate: false }).expect(201)).body);
    await w.as(w.http.post(`/v1/knowledge/courses/${courseId}/publish`), editor).send({ expectedVersion: 1 }).expect(200);
    return courseId;
  };

  const right = [{ questionId: Q1, chosen: [PLAN] }, { questionId: Q2, chosen: ['FALSE'] }];
  const half = [{ questionId: Q1, chosen: [PHOTO] }, { questionId: Q2, chosen: ['FALSE'] }];
  const ask = (who: Headers, examId: string) => get(`/v1/me/exams/${examId}`, who);
  const opened = async (who: Headers, examId: string) => customerExamSchema.strict().parse((await ask(who, examId).expect(200)).body);
  const send = (who: Headers, examId: string, body: object) => w.as(w.http.post(`/v1/me/exams/${examId}/attempts`), who).send(body);
  const answered = async (who: Headers, examId: string, attempt: number, answers: readonly object[] = right, number = 1) => customerExamSchema.strict().parse((await send(who, examId, { number, attempt, answers }).expect(200)).body);
  const refusal = async (who: Headers, examId: string, body: object, status = 409) => w.problem(await send(who, examId, { number: 1, attempt: 1, answers: right, ...body }).expect(status)).code;
  const articleOf = async (who: Headers, articleId: string) => customerArticleSchema.strict().parse((await get(`/v1/me/articles/${articleId}`, who).expect(200)).body);
  const courseOf = async (who: Headers, courseId: string) => academyCourseSchema.strict().parse((await get(`/v1/me/courses/${courseId}`, who).expect(200)).body);
  const complete = (who: Headers, articleId: string) => w.as(w.http.put(`/v1/me/articles/${articleId}/completion`), who).send({ number: 1 });

  it('is written by an editor, half written while it is off, and says which question lacks what before it is on', async () => {
    const path = ofEditors('article', await published());
    expect(await written(path)).toMatchObject({
      kind: 'ARTICLE', productId: w.productA, title: 'Cambiar la clave', version: 0, number: 1, enabled: false, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [], articles: [], answered: 0, passed: 0, updatedAt: null, updatedBy: null,
    });
    const halfWritten = content({ enabled: false, questions: [choice({ text: '' }), statement({ answer: null })] });
    const version = await saved(path, halfWritten);
    expect(await written(path, boss)).toMatchObject({ ...halfWritten, language: 'es', version, questions: halfWritten.questions.map((question) => ({ ...question, translations: [], asked: 0, missed: 0 })), updatedBy: { displayName: 'Edith Editor' } });
    for (const [change, field, reason, question] of [
      [{}, 'questions', 'REQUIRED', 1],
      [{ questions: [choice(), statement({ answer: null })] }, 'questions', 'ANSWER', 2],
      [{ questions: [] }, 'questions', 'REQUIRED', undefined],
      [{ passMark: 0 }, 'passMark', 'INVALID', undefined],
      [{ attemptsPerDay: 11 }, 'attemptsPerDay', 'INVALID', undefined],
    ] as const) {
      const { body } = await put(path, version, { ...halfWritten, enabled: true, ...change }).expect(422);
      expect(body).toMatchObject({ code: 'INVALID_EXAM', field, reason, ...(question === undefined ? {} : { question }) });
    }
    const complete2 = await saved(path, content(), version);
    expect(complete2).toBe(version + 1);
    expect(w.problem(await put(path, version, content()).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
  });

  it('completes its article when a customer passes it, and tells whoever does not where to review what they missed', async () => {
    const articleId = await examined();
    const courseId = await publishedCourse([articleId]);
    const customer = await w.customer();
    expect(await articleOf(customer, articleId)).toMatchObject({ completion: null, exam: { questionCount: 2, passMark: 100, passedAt: null } });
    expect(w.problem(await complete(customer, articleId).expect(409)).code).toBe('EXAM_REQUIRED');

    const { body } = await ask(customer, articleId).expect(200);
    expect(customerExamSchema.strict().parse(body)).toEqual({
      id: articleId, kind: 'ARTICLE', title: 'Cambiar la clave', language: 'es', number: 1, questionCount: 2, needed: 2, passedAt: null, hasCertificate: false, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, last: null,
      questions: [{ id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: PLAN, text: 'El plano' }, { id: PHOTO, text: 'La foto' }] }, { id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [] }],
    });
    expect(JSON.stringify(body)).not.toMatch(/"(right|answer|reviewArticleId)"/);

    const first = await answered(customer, articleId, 1, half);
    expect(first).toMatchObject({ passedAt: null, attempt: 2, attemptsLeft: 2, last: { right: 1, total: 2, needed: 2, passed: false, missed: [{ text: '¿Qué se sube primero?', article: { id: articleId, title: 'Cambiar la clave' } }] } });
    expect(first.questions).toHaveLength(2);
    expect((await articleOf(customer, articleId)).completion).toBeNull();
    expect(await refusal(customer, articleId, { attempt: 1 })).toBe('EXAM_ALREADY_ANSWERED');

    const second = await answered(customer, articleId, 2);
    expect(second).toMatchObject({ passedAt: expect.any(String) as unknown, questions: [], last: { right: 2, passed: true, missed: [] } });
    const article = await articleOf(customer, articleId);
    expect(article).toMatchObject({ completion: { completedAt: second.passedAt, updated: false }, exam: { passedAt: second.passedAt } });
    expect(await courseOf(customer, courseId)).toMatchObject({ completedCount: 1, finishedAt: second.passedAt, exam: null });
    expect(articleCompletionSchema.parse((await complete(customer, articleId).expect(200)).body).completedAt).toBe(second.passedAt); // it was completed: said again, it is the same
    expect(await refusal(customer, articleId, { attempt: 3 })).toBe('EXAM_ALREADY_ANSWERED');
  });

  it('is asked whole in the language of the customer once it is all said in it, with the same attempts and right answers (ADR-0172 §6)', async () => {
    const articleId = await published({ title: 'Entrar' });
    const translation = `/v1/knowledge/articles/${articleId}/translations/en`;
    const { version } = (await w.as(w.http.put(`${translation}/draft`), editor).send({ title: 'Sign in', summary: 'The steps', text: 'Open it.', expectedVersion: 2 }).expect(200)).body as { version: number };
    await w.as(w.http.post(`${translation}/publish`), editor).send({ original: 1, expectedVersion: version }).expect(200);
    const path = ofEditors('article', articleId);
    const plan = { language: 'en' as const, text: 'What goes up first?', options: [{ id: PLAN, text: 'The plan' }, { id: PHOTO, text: 'The picture' }] };
    const book = { language: 'en' as const, text: 'The book closes by itself.', options: [] };
    const customer = await w.customer();
    const asked = async (language: string) => {
      const exam = customerExamSchema.strict().parse((await get(`/v1/me/exams/${articleId}`, customer).query({ language }).expect(200)).body);
      return [exam.title, exam.language, exam.number, exam.attemptsLeft, ...exam.questions.map(({ text }) => text)];
    };
    const original = ['¿Qué se sube primero?', 'El libro se cierra solo.'];

    const half1 = await saved(path, content({ questions: [choice({ translations: [plan] }), statement()] }));
    expect(await asked('en')).toEqual(['Sign in', 'es', 1, 3, ...original]);
    const whole = await saved(path, content({ questions: [choice({ translations: [plan] }), statement({ translations: [book] })] }), half1);
    expect(await asked('en')).toEqual(['Sign in', 'en', 1, 3, plan.text, book.text]);
    await answered(customer, articleId, 1, half);
    expect(await asked('en')).toEqual(['Sign in', 'en', 1, 2, plan.text, book.text]);

    // Who does not know of the languages leaves them, to be updated when what the question says changes.
    const reworded = await saved(path, content({ questions: [choice({ text: '¿Qué se sube antes?' }), statement()] }), whole);
    expect((await written(path)).questions.map(({ translations }) => translations)).toEqual([[{ ...plan, outdated: true }], [{ ...book, outdated: false }]]);
    expect(await asked('en')).toEqual(['Sign in', 'es', 2, 2, '¿Qué se sube antes?', original[1]]);
    await saved(path, content({ questions: [choice({ text: '¿Qué se sube antes?', translations: [{ ...plan, confirmed: true }] }), statement()] }), reworded);
    expect(await asked('en')).toEqual(['Sign in', 'en', 2, 2, plan.text, book.text]);

    const passed = customerExamSchema.strict().parse((await send(customer, articleId, { number: 2, attempt: 2, language: 'en', answers: right }).expect(200)).body);
    expect([passed.passedAt === null, passed.language]).toEqual([false, 'en']);
    expect(await w.connection.collection('learning_progress').findOne()).toMatchObject({ articles: [{ number: 2, language: 'en' }], exams: [{ number: 2, language: 'en' }] });
    await get(`/v1/me/exams/${articleId}`, customer).query({ language: 'pt' }).expect(422);
    const again = await put(path, 4, content({ questions: [choice(), statement({ translations: [{ ...book, language: 'es' }] })] })).expect(422);
    expect(again.body).toMatchObject({ code: 'INVALID_EXAM', field: 'questions', reason: 'INVALID', question: 2 });
  });

  it('ends a course, reviewed in its articles, and finishes it with them', async () => {
    const [enter, keys, foreign] = [await published({ title: 'Entrar' }), await published(), await published({ title: 'Ajeno' })];
    const courseId = await publishedCourse([enter, keys]);
    const path = ofEditors('course', courseId);
    const { body: refused } = await put(path, 0, content({ questions: [choice({ reviewArticleId: enter }), statement({ reviewArticleId: foreign })] })).expect(422);
    expect(refused).toMatchObject({ code: 'INVALID_EXAM', field: 'questions', reason: 'REVIEW', question: 2 });
    await saved(path, content({ questions: [choice({ reviewArticleId: enter }), statement({ reviewArticleId: keys })] }));
    expect((await written(path)).articles).toEqual([{ id: enter, title: 'Entrar', published: true }, { id: keys, title: 'Cambiar la clave', published: true }]);

    const customer = await w.customer();
    const summaries = async () => academySchema.strict().parse((await get('/v1/me/academy', customer).expect(200)).body).courses;
    expect(await summaries()).toMatchObject([{ id: courseId, completedCount: 0, finishedAt: null, exam: { questionCount: 2, passMark: 100, passedAt: null } }]);
    expect((await answered(customer, courseId, 1, half)).last?.missed).toEqual([{ text: '¿Qué se sube primero?', article: { id: enter, title: 'Entrar' } }]);
    const { passedAt } = await answered(customer, courseId, 2);
    expect(await courseOf(customer, courseId)).toMatchObject({ completedCount: 0, finishedAt: null, exam: { passedAt } });
    for (const articleId of [enter, keys]) await complete(customer, articleId).expect(200);
    expect(await summaries()).toMatchObject([{ completedCount: 2, finishedAt: expect.any(String) as unknown, exam: { passedAt } }]);
  });

  it('gives each person their attempts of the day, and none more', async () => {
    const articleId = await examined({ attemptsPerDay: 1 });
    const spent = await answered(await w.customer(), articleId, 1, []);
    expect(spent).toMatchObject({ attempt: 2, attemptsLeft: 0, nextAttemptAt: expect.any(String) as unknown, questions: [], last: { right: 0, missed: [{}, {}] } });
    expect(await refusal(await w.customer(), articleId, { attempt: 2 })).toBe('EXAM_ATTEMPTS_EXHAUSTED');
    await answered(await w.customer({ sub: 'other-1', email: 'other@example.test' }), articleId, 1);

    w.clock.advance({ minutes: 24 * 60 });
    const customer = await w.customer(); // a token of this day
    expect(await opened(customer, articleId)).toMatchObject({ attempt: 2, attemptsLeft: 1, nextAttemptAt: null });
    expect((await answered(customer, articleId, 2)).passedAt).not.toBeNull();
  });

  it('is another one when what it asks changes: nobody spends an attempt on the old one, and whoever passed keeps it', async () => {
    const articleId = await examined();
    const [ana, beto] = [await w.customer({ sub: 'ana-1', email: 'ana@example.test' }), await w.customer({ sub: 'beto-1', email: 'beto@example.test' })];
    const { passedAt } = await answered(ana, articleId, 1);
    const changed = [{ ...choice(), text: '¿Qué se sube al final?' }, statement()];
    await saved(ofEditors('article', articleId), content({ questions: changed }), 1);

    expect(await refusal(beto, articleId, {})).toBe('EXAM_CHANGED');
    expect(await opened(beto, articleId)).toMatchObject({ number: 2, attempt: 1, attemptsLeft: 3, last: null });
    expect(await refusal(beto, articleId, { number: 2, attempt: 2 })).toBe('EXAM_CHANGED');
    expect((await answered(beto, articleId, 1, right, 2)).passedAt).not.toBeNull();
    expect(await opened(ana, articleId)).toMatchObject({ number: 2, passedAt, questions: [] });
  });

  it('spends one attempt however many tabs send it at once', async () => {
    const articleId = await examined();
    for (const sub of ['ana', 'bea', 'cris']) {
      const customer = await w.customer({ sub, email: `${sub}@example.test` });
      const sent = Array.from({ length: 5 }, () => send(customer, articleId, { number: 1, attempt: 1, answers: right }));
      expect((await Promise.all(sent)).map(({ status }) => status).toSorted()).toEqual([200, 409, 409, 409, 409]);
      expect(await opened(customer, articleId)).toMatchObject({ passedAt: expect.any(String) as unknown, attempt: 2 });
    }
    expect([await w.count('exam_attempts'), await w.count('learning_progress')]).toEqual([3, 3]);
  });

  it('tells its editors how it goes, never who missed what, and who passed it by name', async () => {
    const articleId = await examined();
    const path = ofEditors('article', articleId);
    const [ana, beto] = [await w.customer({ sub: 'ana-1', name: 'Ana Ruiz', email: 'ana@example.test' }), await w.customer({ sub: 'beto-1', name: 'Beto Paz', email: 'beto@example.test' })];
    await answered(ana, articleId, 1, half);
    await answered(ana, articleId, 2);
    await answered(beto, articleId, 1, half);
    const { body } = await get(path, editor).expect(200);
    expect(examSchema.strict().parse(body)).toMatchObject({ answered: 2, passed: 1, questions: [{ id: Q1, asked: 2, missed: 2 }, { id: Q2, asked: 2, missed: 0 }] });
    const passes = async (who: Headers) => get(`${path}/passes`, who).expect(200);
    const list = completerListSchema.strict().parse((await passes(boss)).body);
    expect(list).toMatchObject({ total: 1, items: [{ name: 'Ana Ruiz', company: null, completedAt: expect.any(String) as unknown }], nextCursor: null });
    for (const said of [body as unknown, list]) expect(JSON.stringify(said)).not.toMatch(/example\.test|Beto/);
    await get(`${path}/passes?cursor=nada`, editor).expect(422);
  });

  it('is written and read only by the editors of its product', async () => {
    const articleId = await examined();
    const courseId = await publishedCourse([articleId]);
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) {
      const [status, code] = outsider.Authorization === w.agent(w.ada).Authorization ? [403, 'ARTICLE_NOT_ALLOWED'] : [404, 'ARTICLE_NOT_FOUND'];
      for (const asked of [ofEditors('article', articleId), `${ofEditors('article', articleId)}/passes`]) expect(w.problem(await get(asked, outsider).expect(status)).code).toBe(code);
      await put(ofEditors('article', articleId), 1, content(), outsider).expect(status);
      expect(w.problem(await get(ofEditors('course', courseId), outsider).expect(404)).code).toBe('COURSE_NOT_FOUND');
      expect(w.problem(await put(ofEditors('course', courseId), 0, content(), outsider).expect(404)).code).toBe('COURSE_NOT_FOUND');
    }
    for (const who of [await w.customer(), w.service(w.serviceKeyA)]) for (const asked of [ofEditors('article', articleId), `${ofEditors('article', articleId)}/passes`]) await get(asked, who).expect(401);
    for (const unknown of [UNKNOWN, 'nada']) expect(w.problem(await get(ofEditors('article', unknown), editor).expect(404)).code).toBe('ARTICLE_NOT_FOUND');
    await get(`/v1/knowledge/exams/video/${articleId}`, editor).expect(422);
    await put(ofEditors('article', articleId), 1, { ...content(), secret: true }).expect(422);
  });

  it('is taken only by who reads its article, while it is on', async () => {
    const [articleId, half2, draft] = [await examined(), await examined({ enabled: false }, { title: 'Apagado' }), await drafted({ title: 'Próximamente' })];
    await saved(ofEditors('article', draft), content());
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Mi cuenta');
    const member = await w.groupCustomer(group);
    expect((await answered(member, articleId, 1)).passedAt).not.toBeNull();

    const [customer, foreigner] = [await w.customer(), await w.customer({}, w.productB, 'B')];
    for (const [who, hidden] of [[foreigner, articleId], [customer, half2], [customer, draft], [customer, UNKNOWN], [customer, 'nada']] as const) {
      expect(w.problem(await ask(who, hidden).expect(404)).code).toBe('EXAM_NOT_FOUND');
      expect(await refusal(who, hidden, {}, 404)).toBe('EXAM_NOT_FOUND');
    }
    expect((await articleOf(customer, half2)).exam).toBeNull();
    for (const wrong of [{ attempt: 0 }, { answers: [{ questionId: 'nada', chosen: [] }] }, { answers: [{ questionId: Q1, chosen: Array(7).fill(PLAN) }] }, { secret: true }]) await send(customer, articleId, { number: 1, attempt: 1, answers: right, ...wrong }).expect(422);
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await ask(who, articleId).expect(401);
      await send(who, articleId, { number: 1, attempt: 1, answers: right }).expect(401);
    }
    expect(await w.count('exam_attempts')).toBe(1);
  });

  it('forgets what was answered: it is neither kept, nor logged, nor asked of the database, nor in an event', async () => {
    const articleId = await examined();
    const customer = await w.customer();
    await leavesNoTrace('cualquiercosa', async () => {
      await answered(customer, articleId, 1, [{ questionId: Q1, chosen: ['cualquiercosa'] }]);
    });
    const [attempt] = await w.connection.collection('exam_attempts').find({}).toArray();
    expect(Object.keys(attempt ?? {}).toSorted()).toEqual(['_id', 'answeredAt', 'attempt', 'contactId', 'examId', 'missed', 'needed', 'number', 'passed', 'productId', 'right', 'tenantId', 'total']);
    await w.dispatcher.drain();
    expect(await w.connection.collection('outbox').countDocuments({ type: /attempt|pass|answer/ })).toBe(0);
    const audited = await w.connection.collection('audit_entries').find({ eventType: /^knowledge\.exam/ }).toArray();
    expect(audited.map(({ facts }) => facts as unknown)).toEqual([{ productId: w.productA, articleId, enabled: true, number: 1 }]);
    for (const collection of ['audit_entries', 'outbox']) expect(JSON.stringify(await w.connection.collection(collection).find({}).toArray())).not.toContain('plano');
  });

  it('is erased with the person who took it, and with its product', async () => {
    const articleId = await examined();
    const [ana, beto] = [await w.customer({ sub: 'ana-1', name: 'Ana Ruiz', email: 'ana@example.test' }), await w.customer({ sub: 'beto-1', email: 'beto@example.test' })];
    await answered(ana, articleId, 1, half);
    await answered(ana, articleId, 2);
    await answered(beto, articleId, 1, half);
    const contactId = completerListSchema.parse((await get(`${ofEditors('article', articleId)}/passes`, editor).expect(200)).body).items[0]?.contactId ?? '';
    const kept = async () => readerDataListSchema.strict().parse((await get(`/v1/knowledge/readers/${contactId}`, boss).expect(200)).body).items;
    expect(await kept()).toEqual([{ productId: w.productA, readings: 0, completed: 1, passed: 1, attempts: 2, certificates: 0 }]);
    await w.as(w.http.delete(`/v1/knowledge/products/${w.productA}/readers/${contactId}`), boss).expect(204);
    expect(await kept()).toEqual([]);
    expect(await opened(ana, articleId)).toMatchObject({ passedAt: null, attempt: 1, last: null });
    expect(await written(ofEditors('article', articleId))).toMatchObject({ answered: 1, passed: 0 });

    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true })); // who may delete a product (ADR-0115)
    const root = w.agent(w.root);
    await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), root).expect(204);
    await w.as(w.http.delete(`/v1/products/${w.productA}`), root).expect(204);
    expect([await w.count('exams'), await w.count('exam_attempts'), await w.count('learning_progress')]).toEqual([0, 0, 0]);
  });
});
