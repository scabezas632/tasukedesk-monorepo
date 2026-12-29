import { academySchema, companyPersonListSchema, companyPersonSchema, companySubjectListSchema, companySubjectSchema, knowledgeSettingsSchema, courseCreatedSchema } from '@tasuke/contracts';
import type { CompanyPerson, CompanyPersonList, CompanySubject, CompanySubjectList } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { AddCompanyDomain } from '../src/contacts/application/add-company-domain.js';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { DeactivateProduct } from '../src/products/application/product-activation.js';
import { academyWorld } from './support/academy-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const [ACME, BETA] = ['Constructora Acme', 'Inmobiliaria Beta'];
const PEOPLE = '/v1/me/company-progress/people';
const SUBJECTS = '/v1/me/company-progress/subjects';

/** ADR-0170 §10 through the real app: whoever follows the training of a company sees what its people completed and passed. */
describe('the progress of a company (ADR-0170 §10)', () => {
  const { w, people, settings, published } = academyWorld();
  const logs = captureLogs();
  let { editor, boss } = people();
  let acmeId = '';
  beforeEach(async () => {
    ({ editor, boss } = people());
    acmeId = expectOk(await w.app.get(CreateCompany).execute({ actor: admin, name: ACME })).companyId;
    expectOk(await w.app.get(CreateCompany).execute({ actor: admin, name: BETA }));
  });

  const QUESTION = '00000000-0000-7000-8000-0000000000c1';
  const get = (path: string, who: Headers) => w.as(w.http.get(path), who);
  const put = (path: string, who: Headers) => w.as(w.http.put(path), who);
  /** «Las empresas ven el avance de su gente» of product A. */
  const show = (showsCompanyProgress: boolean, who = boss) => settings(who, 'patch').send({ showsCompanyProgress });

  /** Each one as their product names them, with their company; only Ana follows the training of hers. */
  const ana = (claims: object = {}) => w.customer({ sub: 'ana', name: 'Ana Rivas', email: 'ana@example.test', company: ACME, companyScope: true, ...claims });
  const beto = (claims: object = {}) => w.customer({ sub: 'beto', name: 'Beto Díaz', email: 'beto@example.test', company: ACME, ...claims });
  const carla = () => w.customer({ sub: 'carla', name: 'Carla Núñez', email: 'carla@example.test', company: BETA, companyScope: true });

  const complete = (who: Headers, articleId: string) => put(`/v1/me/articles/${articleId}/completion`, who).send({ number: 1 }).expect(200);
  /** The exam of an article or of a course, which asks for one thing. */
  const examOf = (kind: 'article' | 'course', id: string, reviewArticleId: string | null) =>
    put(`/v1/knowledge/exams/${kind}/${id}`, editor)
      .send({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [{ id: QUESTION, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId }], expectedVersion: 0 })
      .expect(200);
  const answer = (who: Headers, examId: string, chosen: 'TRUE' | 'FALSE', attempt = 1) => w.as(w.http.post(`/v1/me/exams/${examId}/attempts`), who).send({ number: 1, attempt, answers: [{ questionId: QUESTION, chosen: [chosen] }] }).expect(200);
  const courseOf = async (articleIds: readonly string[], title = 'Primeros pasos'): Promise<string> => {
    const { id } = courseCreatedSchema.parse((await w.as(w.http.post('/v1/knowledge/courses'), editor).send({ productId: w.productA, title, description: 'Para empezar', articleIds, certificate: false }).expect(201)).body);
    await w.as(w.http.post(`/v1/knowledge/courses/${id}/publish`), editor).send({ expectedVersion: 1 }).expect(200);
    return id;
  };

  const seen = async (who: Headers, query = ''): Promise<CompanyPersonList> => companyPersonListSchema.strict().parse((await get(`${PEOPLE}${query}`, who).expect(200)).body);
  const names = async (who: Headers) => (await seen(who)).items.map(({ name }) => name);
  const idOf = async (who: Headers): Promise<string> => ((await get('/v1/me', who).expect(200)).body as { id: string }).id;
  const person = async (who: Headers, id: string): Promise<CompanyPerson> => companyPersonSchema.strict().parse((await get(`${PEOPLE}/${id}`, who).expect(200)).body);
  const done = async (who: Headers): Promise<CompanySubjectList['items']> => companySubjectListSchema.strict().parse((await get(SUBJECTS, who).expect(200)).body).items;
  const subject = async (who: Headers, id: string, query = ''): Promise<CompanySubject> => companySubjectSchema.strict().parse((await get(`${SUBJECTS}/${id}${query}`, who).expect(200)).body);
  const refused = async (who: Headers, path = PEOPLE, status = 403) => w.problem(await get(path, who).expect(status)).code;
  const offered = async (who: Headers) => academySchema.strict().parse((await get('/v1/me/academy', who).expect(200)).body).companyProgress;

  it('is seen by whoever their product says follows it, once its administrator turned it on, and no longer once they turn it off', async () => {
    const enter = await published({ title: 'Entrar' });
    await complete(await beto(), enter);
    const theirs = `${PEOPLE}/${await idOf(await beto())}`;
    const nobody = async () => {
      for (const who of [await ana(), await beto()]) {
        expect(await offered(who)).toBe(false);
        for (const path of [PEOPLE, theirs, SUBJECTS, `${SUBJECTS}/${enter}`]) expect(await refused(who, path)).toBe('COMPANY_PROGRESS_NOT_ALLOWED');
      }
    };
    await nobody(); // the mark alone gives nothing: products were already sending it
    await show(true, editor).expect(403);
    await nobody();

    await show(true).expect(204);
    expect(knowledgeSettingsSchema.parse((await settings(boss).expect(200)).body)).toMatchObject({ showsCompanyProgress: true, sharesCertificates: false, suggestsArticles: false });
    expect([await offered(await ana()), await names(await ana()), (await done(await ana())).map(({ title }) => title)]).toEqual([true, ['Beto Díaz'], ['Entrar']]);
    expect(await offered(await beto())).toBe(false);
    for (const path of [PEOPLE, theirs, SUBJECTS, `${SUBJECTS}/${enter}`]) expect(await refused(await beto(), path)).toBe('COMPANY_PROGRESS_NOT_ALLOWED');

    await show(false).expect(204);
    await nobody();
  });

  it('is what each of its people completed and passed, and when, and nothing else of what they did', async () => {
    const [enter, invite, pay] = [await published({ title: 'Entrar' }), await published({ title: 'Invitar' }), await published({ title: 'Pagar' })];
    const start = await courseOf([enter, invite]);
    await examOf('article', invite, null);
    await examOf('article', pay, null);
    await show(true).expect(204);

    const day = () => w.clock.now().toISOString();
    const first = day();
    await complete(await beto(), enter);
    w.clock.advance({ minutes: 24 * 60 });
    const second = day();
    await answer(await beto(), invite, 'TRUE'); // an attempt they did not pass
    await answer(await beto(), invite, 'FALSE', 2);
    await answer(await beto(), pay, 'TRUE'); // one they never passed
    w.clock.advance({ minutes: 24 * 60 });
    await complete(await ana(), enter); // who is in the middle of the course

    expect(await seen(await ana())).toEqual({
      total: 2,
      items: [
        { id: await idOf(await ana()), name: 'Ana Rivas', learningPathCount: 0, courseCount: 0, articleCount: 1, examCount: 0, lastAt: day() },
        { id: await idOf(await beto()), name: 'Beto Díaz', learningPathCount: 0, courseCount: 1, articleCount: 2, examCount: 1, lastAt: second },
      ],
      nextCursor: null,
    });
    const answered = await get(`${PEOPLE}/${await idOf(await beto())}`, await ana()).expect(200);
    expect(companyPersonSchema.strict().parse(answered.body)).toEqual({
      id: await idOf(await beto()),
      name: 'Beto Díaz',
      learningPaths: [],
      courses: [{ id: start, title: 'Primeros pasos', completedAt: second, passedAt: null }],
      articles: [{ id: invite, title: 'Invitar', completedAt: second, passedAt: second }, { id: enter, title: 'Entrar', completedAt: first, passedAt: null }],
    });
    for (const told of [answered.text, (await get(PEOPLE, await ana()).expect(200)).text]) expect(told).not.toMatch(/@|mark|attempt|answer|question|chosen/i);
  });

  it('is the same by course and by article: how many did each, who and when, and nothing else of what they did', async () => {
    const [enter, invite, pay] = [await published({ title: 'Entrar' }), await published({ title: 'Invitar' }), await published({ title: 'Pagar' })];
    const start = await courseOf([enter, invite]);
    await examOf('article', invite, null);
    await examOf('article', pay, null);
    await show(true).expect(204);

    const day = () => w.clock.now().toISOString();
    const first = day();
    await complete(await beto(), enter);
    await answer(await beto(), invite, 'FALSE');
    w.clock.advance({ minutes: 24 * 60 });
    const second = day();
    await complete(await ana(), enter); // who is in the middle of the course
    await answer(await ana(), pay, 'TRUE'); // an exam she did not pass
    await complete(await carla(), enter); // of another company

    const [anaId, betoId] = [await idOf(await ana()), await idOf(await beto())];
    expect(await done(await ana())).toEqual([
      { kind: 'COURSE', id: start, title: 'Primeros pasos', completedCount: 1, passedCount: 0, lastAt: first },
      { kind: 'ARTICLE', id: enter, title: 'Entrar', completedCount: 2, passedCount: 0, lastAt: second },
      { kind: 'ARTICLE', id: invite, title: 'Invitar', completedCount: 1, passedCount: 1, lastAt: first },
    ]);
    const answered = await get(`${SUBJECTS}/${enter.toUpperCase()}`, await ana()).expect(200);
    expect(companySubjectSchema.strict().parse(answered.body)).toEqual({
      kind: 'ARTICLE',
      id: enter,
      title: 'Entrar',
      completedCount: 2,
      passedCount: 0,
      lastAt: second,
      items: [{ id: anaId, name: 'Ana Rivas', completedAt: second, passedAt: null }, { id: betoId, name: 'Beto Díaz', completedAt: first, passedAt: null }],
      nextCursor: null,
    });
    expect((await subject(await ana(), invite)).items).toEqual([{ id: betoId, name: 'Beto Díaz', completedAt: first, passedAt: first }]);
    expect((await subject(await carla(), enter)).items.map(({ name }) => name)).toEqual(['Carla Núñez']);
    for (const told of [answered.text, (await get(SUBJECTS, await ana()).expect(200)).text]) expect(told).not.toMatch(/@|mark|attempt|answer|question|chosen/i);
    for (const [who, id] of [[await ana(), pay], [await carla(), invite], [await carla(), start], [await ana(), betoId], [await ana(), 'nada']] as const) expect(await refused(who, `${SUBJECTS}/${id}`, 404)).toBe('COMPANY_SUBJECT_NOT_FOUND');
  });

  it('says the same both ways, also of what changed since and of an exam of something not completed, and nothing of what is no longer read', async () => {
    const [enter, invite, pay, gone] = [await published({ title: 'Entrar' }), await published({ title: 'Invitar' }), await published({ title: 'Pagar' }), await published({ title: 'Vender' })];
    const [start, charge] = [await courseOf([enter, invite]), await courseOf([pay], 'Cobrar')];
    await examOf('article', invite, null);
    await examOf('course', charge, pay);
    await show(true).expect(204);
    await complete(await beto(), enter);
    await answer(await beto(), invite, 'FALSE'); // with which they finish the course
    await complete(await beto(), gone);
    w.clock.advance({ minutes: 5 });
    await answer(await ana(), charge, 'FALSE'); // the exam of a course she did not walk
    await complete(await ana(), enter);
    const changed = await put(`/v1/knowledge/articles/${enter}/draft`, editor).send({ title: 'Entrar', summary: 'Los pasos', text: 'Ahora con código', topicIds: [people().topicId], language: 'es', expectedVersion: 2 }).expect(200);
    await w.as(w.http.post(`/v1/knowledge/articles/${enter}/publish`), editor).send({ expectedVersion: (changed.body as { version: number }).version, changeMatters: true }).expect(200);

    const sum = (counts: readonly number[]): number => counts.reduce((total, count) => total + count, 0);
    const bothWays = async (): Promise<readonly string[]> => {
      const follower = await ana();
      const [{ items: everybody }, everything] = [await seen(follower), await done(follower)];
      const fact = (personId: string, subjectId: string, { completedAt, passedAt }: { readonly completedAt: string | null; readonly passedAt: string | null }) => [personId, subjectId, completedAt, passedAt].join(' ');
      const byPerson: string[] = [];
      for (const { id } of everybody) {
        const { courses, articles } = await person(follower, id);
        byPerson.push(...[...courses, ...articles].map((one) => fact(id, one.id, one)));
      }
      const bySubject: string[] = [];
      for (const { id } of everything) bySubject.push(...(await subject(follower, id)).items.map((one) => fact(one.id, id, one)));
      expect(bySubject.sort()).toEqual(byPerson.sort());
      expect([sum(everybody.map(({ courseCount }) => courseCount)), sum(everybody.map(({ articleCount }) => articleCount)), sum(everybody.map(({ examCount }) => examCount))]).toEqual([
        sum(everything.filter(({ kind }) => kind === 'COURSE').map(({ completedCount }) => completedCount)),
        sum(everything.filter(({ kind }) => kind === 'ARTICLE').map(({ completedCount }) => completedCount)),
        sum(everything.map(({ passedCount }) => passedCount)),
      ]);
      return everything.map(({ title, completedCount, passedCount }) => `${title} ${String(completedCount)} ${String(passedCount)}`);
    };
    expect(await bothWays()).toEqual(['Cobrar 0 1', 'Primeros pasos 1 0', 'Entrar 2 0', 'Invitar 1 1', 'Vender 1 0']);
    await w.as(w.http.post(`/v1/knowledge/articles/${gone}/archive`), editor).send({ expectedVersion: 2 }).expect(200);
    await w.as(w.http.post(`/v1/knowledge/courses/${start}/archive`), editor).send({ expectedVersion: 2 }).expect(200);
    expect(await bothWays()).toEqual(['Cobrar 0 1', 'Entrar 2 0', 'Invitar 1 1']);
    for (const id of [gone, start]) expect(await refused(await ana(), `${SUBJECTS}/${id}`, 404)).toBe('COMPANY_SUBJECT_NOT_FOUND');
  });

  it('is of the people who belong to that company now, and of nobody else', async () => {
    const enter = await published({ title: 'Entrar' });
    for (const who of [await ana(), await beto(), await carla()]) await complete(who, enter);
    await show(true).expect(204);
    const [anaId, betoId, carlaId] = [await idOf(await ana()), await idOf(await beto()), await idOf(await carla())];
    expect([await names(await ana()), await names(await carla())]).toEqual([['Ana Rivas', 'Beto Díaz'], ['Carla Núñez']]);
    for (const [who, id] of [[await ana(), carlaId], [await carla(), anaId], [await carla(), betoId], [await ana(), 'nada'], [await ana(), carlaId.replace(/.$/, 'f')]] as const) expect(await refused(who, `${PEOPLE}/${id}`, 404)).toBe('COMPANY_PERSON_NOT_FOUND');
    expect((await person(await ana(), betoId.toUpperCase())).name).toBe('Beto Díaz');

    await get('/v1/me', await beto({ company: BETA })).expect(200); // who works for the other one from now on
    expect([await names(await ana()), await names(await carla())]).toEqual([['Ana Rivas'], ['Beto Díaz', 'Carla Núñez']]);
    expect(await refused(await ana(), `${PEOPLE}/${betoId}`, 404)).toBe('COMPANY_PERSON_NOT_FOUND');
    const alone = await w.customer({ sub: 'eva', name: 'Eva Soto', email: 'eva@example.test', companyScope: true });
    expect([await offered(alone), await refused(alone)]).toEqual([false, 'COMPANY_PROGRESS_NOT_ALLOWED']); // a mark with no company
    const elsewhere = await ana({ company: 'Sin registrar' }); // a mark of a company that Tasuke Desk does not know, which leaves her contact in the one she had
    expect([await offered(elsewhere), await refused(elsewhere)]).toEqual([false, 'COMPANY_PROGRESS_NOT_ALLOWED']);
    expect(await names(await ana({ company: undefined }))).toEqual(['Ana Rivas']);
  });

  it('is of the company of an e-mail when the token names none', async () => {
    const enter = await published({ title: 'Entrar' });
    await show(true).expect(204);
    const follower = () => w.customer({ sub: 'dora', name: 'Dora Paz', email: 'dora@acme-example.cl', companyScope: true });
    const mate = () => w.customer({ sub: 'elio', name: 'Elio Mena', email: 'elio@acme-example.cl' });
    await complete(await mate(), enter);
    expect(await refused(await follower())).toBe('COMPANY_PROGRESS_NOT_ALLOWED');
    expectOk(await w.app.get(AddCompanyDomain).execute({ actor: admin, companyId: acmeId, domain: 'acme-example.cl' }));
    await get('/v1/me', await mate()).expect(200);
    expect(await names(await follower())).toEqual(['Elio Mena']);
  });

  it('is of the products that turned it on: the one of the token, or those of its group', async () => {
    const enter = await published({ title: 'Entrar' });
    await complete(await beto(), enter);
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Ayuda');
    const follower = await w.groupCustomer(group, { sub: 'ana-group', name: 'Ana Rivas', email: 'ana@example.test', company: ACME, companyScope: true });
    const inOther = await w.customer({ sub: 'ana-b', name: 'Ana Rivas', email: 'ana@example.test', company: ACME, companyScope: true }, w.productB, 'B');
    expect([await refused(follower), await refused(inOther)]).toEqual(['COMPANY_PROGRESS_NOT_ALLOWED', 'COMPANY_PROGRESS_NOT_ALLOWED']);
    await show(true).expect(204);
    expect([await offered(follower), await names(follower)]).toEqual([true, ['Beto Díaz']]);
    expect([await offered(inOther), await refused(inOther)]).toEqual([false, 'COMPANY_PROGRESS_NOT_ALLOWED']); // product B did not
    expectOk(await w.app.get(DeactivateProduct).execute({ actor: admin, productId: w.productA }));
    expect([await offered(follower), await refused(follower)]).toEqual([false, 'COMPANY_PROGRESS_NOT_ALLOWED']);
  });

  it('shows no address in the place of a name, and nothing of who is erased from the academy', async () => {
    const enter = await published({ title: 'Entrar' });
    for (const who of [await ana(), await beto({ name: 'beto@example.test' })]) await complete(who, enter);
    await show(true).expect(204);
    const betoId = await idOf(await beto({ name: 'beto@example.test' }));
    for (const name of ['beto@example.test', 'beto @ example.test', 'beto\uFF20example.test']) {
      await get('/v1/me', await beto({ name })).expect(200);
      expect([await names(await ana()), (await person(await ana(), betoId)).name]).toEqual([['Ana Rivas', null], null]);
    }
    await w.as(w.http.delete(`/v1/knowledge/products/${w.productA}/readers/${betoId}`), boss).expect(204);
    expect(await names(await ana())).toEqual(['Ana Rivas']);
    expect(await refused(await ana(), `${PEOPLE}/${betoId}`, 404)).toBe('COMPANY_PERSON_NOT_FOUND');
  });

  it('comes a page at a time', async () => {
    const enter = await published({ title: 'Entrar' });
    for (const n of [3, 1, 2]) await complete(await w.customer({ sub: `p-${n}`, name: `Persona ${n}`, email: `p${n}@example.test`, company: ACME }), enter);
    await show(true).expect(204);
    const first = await seen(await ana(), '?limit=2');
    expect([first.total, first.items.map(({ name }) => name)]).toEqual([3, ['Persona 1', 'Persona 2']]);
    expect(await seen(await ana(), `?limit=2&cursor=${first.nextCursor ?? ''}`)).toMatchObject({ total: 3, items: [{ name: 'Persona 3' }], nextCursor: null });
    const three = await subject(await ana(), enter, '?limit=2');
    expect([three.completedCount, three.items.map(({ name }) => name)]).toEqual([3, ['Persona 1', 'Persona 2']]);
    expect(await subject(await ana(), enter, `?limit=2&cursor=${three.nextCursor ?? ''}`)).toMatchObject({ completedCount: 3, items: [{ name: 'Persona 3' }], nextCursor: null });
    for (const path of [PEOPLE, `${SUBJECTS}/${enter}`]) for (const query of ['?limit=0', '?limit=101', '?cursor=nada', '?company=Beta']) await get(`${path}${query}`, await ana()).expect(422);
  });

  it('is only for customers, and the log says who was asked for by their id', async () => {
    const enter = await published({ title: 'Entrar' });
    await complete(await beto(), enter);
    await show(true).expect(204);
    const everything = [PEOPLE, `${PEOPLE}/${await idOf(await beto())}`, SUBJECTS, `${SUBJECTS}/${enter}`];
    for (const who of [w.agent(w.ada), editor, boss, w.service(w.serviceKeyA)]) for (const path of everything) await get(path, who).expect(401);
    const follower = await ana();
    logs.start();
    logs.expectLive();
    for (const path of everything) await get(path, follower).expect(200);
    for (const line of logs.lines) expect(line).not.toMatch(/Beto|Díaz|Rivas|@example\.test|Acme/);
  });
});
