// @vitest-environment node
import { createClient, TasukeApiError } from '@tasuke/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  answerExam,
  completeArticle,
  correctCertificate,
  openCertificate,
  readAcademy,
  readCertificates,
  readCompanyPeople,
  readCompanyPerson,
  readCompanySubject,
  readCompanySubjects,
  readExam,
  readCourse,
  readLearningPath,
  readSection,
  searchAcademy,
  shareCertificate,
} from '../../src/api/academy-api.ts';
import { WidgetApi } from '../../src/api/widget-api.ts';
import { startDevServer } from '../dev-server.ts';
import { DEMO_AUDIO, DEMO_CAPTIONS, DEMO_COVER, DEMO_ACADEMY, DEMO_ARTICLES, DEMO_EXAMS, DEMO_IMAGE, DEMO_COURSES, DEMO_LEARNING_PATHS, DEMO_VIDEO } from '../demo-articles.ts';
import { DEMO_PEOPLE } from '../demo-people.ts';
import type { DemoExam, DemoCourse, DemoLearningPath } from '../demo-articles.ts';
import { DEMO_ALIASES, DEMO_PROJECTS } from '../demo-seed.ts';
import { DEFAULT_APPEARANCE, GROUP_NAME } from '../fake-api.ts';
import { rightAnswers } from '../fake-exams.ts';
import type { DevServer } from '../dev-server.ts';

let server: DevServer;
const tokenFor = async (customer: string, name?: string, follows = false): Promise<string> =>
  ((await (await fetch(`${server.url}/demo/token?${new URLSearchParams({ customer, ...(name === undefined ? {} : { name }), ...(follows ? { follows: '1' } : {}) }).toString()}`)).json()) as { token: string }).token;
const apiAs = (customer: string, productKey = server.productKey) =>
  new WidgetApi({ apiUrl: server.url, productKey, getToken: () => tokenFor(customer) });
const control = (path: string, body: unknown = {}) =>
  fetch(`${server.url}/__fake${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  server = await startDevServer({ port: 0, api: { kind: 'fake' } });
});
afterAll(() => server.close());
beforeEach(async () => {
  await control('/reset');
});

describe('the development server', () => {
  it('serves the demo host page', async () => {
    const page = await fetch(`${server.url}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Producto anfitrión ficticio');
  });

  it('never serves a file outside its folders', async () => {
    expect((await fetch(`${server.url}/dist/..%2fpackage.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/demo/%2e%2e/package.json`)).status).toBe(404);
  });
});

describe('the store of the videos', () => {
  const bytes = async (range?: string, query = ''): Promise<[number, string | null, number]> => {
    const answer = await fetch(`${server.url}/demo/videos/720p.webm${query}`, range === undefined ? {} : { headers: { range } });
    return [answer.status, answer.headers.get('content-range'), (await answer.arrayBuffer()).byteLength];
  };

  it('answers the part of a video that is asked for, as S3 does', async () => {
    const [status, range, size] = await bytes();
    expect([status, range]).toEqual([200, null]);
    expect(await bytes('bytes=0-')).toEqual([206, `bytes 0-${size - 1}/${size}`, size]);
    expect(await bytes('bytes=10-19')).toEqual([206, `bytes 10-19/${size}`, 10]);
  });

  it('refuses an address that expired', async () => {
    expect((await bytes(undefined, '?expired'))[0]).toBe(403);
  });
});

describe('the fake customer API', () => {
  it('answers the appearance of its product without a token, with an ETag that revalidates, and a 404 for another product', async () => {
    const client = (productKey: string) => createClient({ baseUrl: server.url, productKey, auth: { type: 'bearer', getToken: () => Promise.reject(new Error('no token')) } });
    const first = await client(server.productKey).widgetAppearanceLoad();
    expect(first).toMatchObject({ status: 'modified', appearance: DEFAULT_APPEARANCE });
    const etag = first.etag ?? '';
    expect(etag).toMatch(/^".+"$/);
    expect(await client(server.productKey).widgetAppearanceLoad({ etag })).toEqual({ status: 'not-modified', etag });
    expect(DEFAULT_APPEARANCE.colors.light.edge).toBe('#868991'); // the theme's color-mix(ink 51%, surface)
    await expect(client('another-product').widgetAppearanceLoad()).rejects.toMatchObject({ status: 404, code: 'PRODUCT_NOT_FOUND' });
  });

  it('opens a ticket and lists it for its customer only', async () => {
    const ana = apiAs('ana');
    const opened = await ana.openTicket({ body: 'No puedo subir el libro de obra', subject: 'Libro de obra' });
    expect(opened.number).toMatch(/^[A-Z]{2,5}-\d+$/);
    expect((await ana.listMyTickets()).items.map((item) => item.id)).toEqual([opened.id]);
    expect((await apiAs('bruno').listMyTickets()).items).toEqual([]);
  });

  it('pages the list with an opaque cursor', async () => {
    const ana = apiAs('ana');
    for (let i = 0; i < 23; i += 1) await ana.openTicket({ body: `Consulta ${i}` });
    const first = await ana.listMyTickets();
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).not.toBeNull();
    const second = await ana.listMyTickets(first.nextCursor ?? undefined);
    expect(second.items).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
  });

  it('shows the customer only public messages, authored by the customer or by Support', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/support-reply`, { body: 'Nota interna: revisar logs', internal: true });
    await control(`/tickets/${id}/support-reply`, { body: '¿Qué versión tienes?' });
    const view = await ana.getTicket(id);
    expect(view.messages.map((message) => [message.author, message.body])).toEqual([
      ['CUSTOMER', 'Hola'],
      ['SUPPORT', '¿Qué versión tienes?'],
    ]);
  });

  it('answers 404 for a ticket of another customer', async () => {
    const { id } = await apiAs('ana').openTicket({ body: 'Hola' });
    await expect(apiAs('bruno').getTicket(id)).rejects.toMatchObject({ status: 404, code: 'TICKET_NOT_FOUND' });
  });

  it('opens a follow-up when the customer writes on a closed ticket, and reuses it for the next message', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/category`, { category: 'CLOSED' });
    const first = await ana.reply(id, 'Sigue sin andar');
    expect(first.ticketId).not.toBe(id);
    expect((await ana.reply(id, 'Y otra cosa')).ticketId).toBe(first.ticketId);
    expect((await ana.getTicket(first.ticketId)).messages.map((message) => message.body)).toEqual(['Sigue sin andar', 'Y otra cosa']);
  });

  // ADR-0107 point 15: like the API, a SOLVED ticket says when it was solved, and a reply that reopens it drops the date.
  it('dates a solved ticket in its view and in the list, and drops the date when the customer reopens it', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    expect(await ana.getTicket(id)).not.toHaveProperty('solvedAt');
    await control(`/tickets/${id}/category`, { category: 'SOLVED' });
    const { solvedAt } = await ana.getTicket(id);
    expect(Number.isNaN(Date.parse(solvedAt ?? ''))).toBe(false);
    expect((await ana.listMyTickets()).items.find((item) => item.id === id)).toMatchObject({ solvedAt });
    await ana.reply(id, 'Volvió a pasar');
    expect(await ana.getTicket(id)).toMatchObject({ statusCategory: 'OPEN' });
    expect(await ana.getTicket(id)).not.toHaveProperty('solvedAt');
  });

  it('refuses a message on a discarded ticket without revealing why', async () => {
    const ana = apiAs('ana');
    const { id } = await ana.openTicket({ body: 'Hola' });
    await control(`/tickets/${id}/category`, { category: 'DISCARDED' });
    await expect(ana.reply(id, 'Hola?')).rejects.toMatchObject({ status: 409, code: 'CONVERSATION_CLOSED' });
  });

  it('refuses an invalid subject with the field and never the value', async () => {
    const error: unknown = await apiAs('ana').openTicket({ body: 'Hola', subject: 'a'.repeat(201) }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TasukeApiError);
    expect(error).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', errors: [{ pointer: '#/subject' }] });
    expect(JSON.stringify(error)).not.toContain('aaaa');
  });

  // ADR-0118 §7: the form a test gives a customer, with the options of a HOST field read from the customer's token, as the real API answers `GET /v1/me/form`.
  it("answers the customer's form, with a HOST field's options from the token, and an empty form by default", async () => {
    expect(await apiAs('ana').customerForm()).toEqual({ fields: [], topics: [], suggestsArticles: false });
    const host = { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01', key: 'projectId', label: 'Obra', help: null, type: 'SELECT', fill: 'SUGGESTED', source: 'HOST', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, condition: null };
    const unsigned = { ...host, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02', key: 'contractId', label: 'Contrato' };
    expect((await control('/form', { customer: 'ana', form: { fields: [host, unsigned], topics: [] } })).status).toBe(204);
    const form = await apiAs('ana').customerForm();
    expect(form.fields.map((field) => [field.key, field.options])).toEqual([['projectId', DEMO_PROJECTS]]); // the token signs no contracts: left out
    expect(await apiAs('bruno').customerForm()).toEqual({ fields: [], topics: [], suggestsArticles: false });
  });

  // ADR-0118 §8: the product's context travels as the contracts bound it; a malformed one is refused like the real API refuses it.
  it('takes the context of a new request, and refuses one the contract does not take', async () => {
    await expect(apiAs('ana').openTicket({ body: 'Hola', context: { appVersion: '4.2.1', build: 42 } })).resolves.toMatchObject({ number: expect.any(String) });
    await expect(apiAs('ana').openTicket({ body: 'Hola', context: { nested: { a: 1 } } as never })).rejects.toMatchObject({ status: 422, errors: [{ pointer: '#/context' }] });
  });

  // ADR-0170 §8: the academy, as `customer-academy.ts` of the real API answers it.
  it('answers the academy of the product by first-level topic, what no topic leads to last, and a section with its topics', async () => {
    const ana = apiAs('ana');
    const { name, sections } = await readAcademy(ana);
    expect(name).toBe(DEMO_ACADEMY);
    expect(sections.map(({ label, articleCount }) => [label, articleCount])).toEqual([['Aplicación móvil', 7], ['Facturación', 2], ['Presupuestos', 2], [null, 1]]);
    const app = await readSection(ana, sections[0]?.id ?? '');
    expect([app.articles.length, ...app.topics.map((topic) => [topic.name, topic.depth, topic.articles.length])]).toEqual([2, ['Problema de inicio de sesión', 1, 3], ['Subir archivos', 1, 2]]);
    expect(await readSection(ana, 'other')).toMatchObject({ label: null, topics: [], articles: [{ title: 'Cómo leer el avance financiero' }] });
    await expect(readSection(ana, 'nothing')).rejects.toMatchObject({ status: 404, code: 'ACADEMY_SECTION_NOT_FOUND' });
  });

  it('finds articles by their words, gives one with its image, and takes what the customer says of it', async () => {
    const ana = apiAs('ana');
    const { items: [found] } = await searchAcademy(ana, 'aplicacion SESIÓN', 'es');
    const { id, text } = await ana.article(found?.id ?? '');
    expect(text).toContain(`attachment:${DEMO_IMAGE}`);
    expect((await ana.articleImage(id, DEMO_IMAGE)).type).toBe('image/svg+xml');
    await expect(ana.recordArticleReading(id, 'ACADEMY', true)).resolves.toBeUndefined();
    await expect(ana.article('0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01')).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' });
    expect(await searchAcademy(ana, 'nada de esto', 'es')).toEqual({ items: [], courses: [] });
  });

  it('finds courses and what the video says, with where each article is, and names the first articles of each topic (ADR-0187)', async () => {
    const ana = apiAs('ana');
    const { items, courses } = await searchAcademy(ana, 'presupuesto', 'es');
    expect(courses.map(({ title, articleCount, marked }) => [title, articleCount, marked.title[0]])).toEqual([['Presupuestos de principio a fin', 2, { text: 'Presupuestos', found: true }]]);
    expect(items.map(({ title, topic, step, moment }) => [title, topic, step?.title, step?.number, moment?.seconds])).toEqual([
      ['Crear un presupuesto desde una plantilla', 'Presupuestos', 'Presupuestos de principio a fin', 1, undefined],
      ['Exportar un presupuesto a Excel sin perder los decimales', 'Presupuestos', 'Presupuestos de principio a fin', 2, undefined],
      ['Subir el libro de obra desde el celular', 'Aplicación móvil', 'Primeros pasos en la obra', 4, 4],
    ]);
    expect((await readAcademy(ana)).sections.map(({ first }) => first.map(({ hasVideo }) => hasVideo))).toEqual([[false, false, false], [false, false], [false, false], [false]]);
  });

  it('says which video an article has, its subtitles and the languages it is heard in, and gives its versions with addresses of the store', async () => {
    const ana = apiAs('ana');
    const { items: [found] } = await searchAcademy(ana, 'subir libro', 'es');
    const { id, video, videos } = await ana.article(found?.id ?? '');
    const offered = DEMO_CAPTIONS.map(({ language, id: captionsId }) => ({ language, id: captionsId }));
    expect([video, videos]).toEqual([{ ...DEMO_VIDEO, captions: offered, audios: [DEMO_AUDIO] }, [{ id: DEMO_VIDEO.id, duration: 12 }]]);
    expect(await Promise.all(offered.map((one) => ana.articleCaptions(id, one.id)))).toEqual(DEMO_CAPTIONS.map(({ cues }) => ({ cues })));
    expect(await (await ana.articleImage(id, DEMO_VIDEO.coverId)).text()).toBe(DEMO_COVER);
    const { versions, duration } = await ana.articleVideo(id, DEMO_VIDEO.id);
    expect([duration, ...versions.map(({ quality, address }) => [quality, address.url])]).toEqual([12, ...['1080p', '720p', '480p'].map((quality) => [quality, `${server.url}/demo/videos/${quality}.webm`])]);
    const english = await ana.articleVideo(id, DEMO_AUDIO.id);
    expect([english.id, english.versions[0]?.address.url]).toEqual([DEMO_AUDIO.id, `${server.url}/demo/videos/1080p.webm?audio=en`]);
  });

  // ADR-0170 §6: as `customer-exams.ts` of the real API corrects it.
  it('asks an exam without saying what is right, corrects it, counts its attempts and completes the article with it', async () => {
    const ana = apiAs('ana');
    const exam = DEMO_EXAMS.find(({ of }) => DEMO_ARTICLES.some((article) => article.id === of)) as DemoExam;
    const { of: id, questions } = exam;
    expect(await ana.article(id)).toMatchObject({ completion: null, exam: { questionCount: questions.length, passedAt: null } });
    await expect(completeArticle(ana, id, 1)).rejects.toMatchObject({ status: 409, code: 'EXAM_REQUIRED' });

    const asked = await readExam(ana, id);
    expect(asked).toMatchObject({ kind: 'ARTICLE', number: 1, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, passedAt: null, last: null });
    expect(JSON.stringify(asked)).not.toMatch(/right|answer/i);
    const wrong = { number: 1, attempt: 1, answers: [] };
    const failed = await answerExam(ana, id, wrong);
    expect(failed).toMatchObject({ attempt: 2, attemptsLeft: 2, last: { right: 0, total: questions.length, passed: false, missed: questions.map(({ text }) => ({ text, article: { id } })) } });
    await expect(answerExam(ana, id, wrong)).rejects.toMatchObject({ status: 409, code: 'EXAM_ALREADY_ANSWERED' });
    await expect(answerExam(ana, id, { ...wrong, number: 2, attempt: 2 })).rejects.toMatchObject({ status: 409, code: 'EXAM_CHANGED' });

    const passed = await answerExam(ana, id, { number: 1, attempt: 2, answers: rightAnswers(exam) });
    expect(passed).toMatchObject({ questions: [], passedAt: expect.any(String), last: { passed: true, missed: [] } });
    expect(await ana.article(id)).toMatchObject({ completion: { updated: false }, exam: { passedAt: passed.passedAt } });
    await expect(completeArticle(ana, id, 1)).resolves.toMatchObject({ updated: false });
    expect(await readExam(apiAs('bruno'), id)).toMatchObject({ attempt: 1, passedAt: null });
    await expect(readExam(ana, '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01')).rejects.toMatchObject({ status: 404, code: 'EXAM_NOT_FOUND' });
  });

  it('leaves no attempt after the ones of a day, and finishes a course with its exam once its articles are completed', async () => {
    const [ana, bruno] = [apiAs('ana'), apiAs('bruno')];
    const exam = DEMO_EXAMS.find(({ of }) => DEMO_COURSES.some((course) => course.id === of)) as DemoExam;
    const { of: id, questions } = exam;
    for (const attempt of [1, 2, 3]) await answerExam(bruno, id, { number: 1, attempt, answers: [] });
    const spent = await readExam(bruno, id);
    expect(spent).toMatchObject({ kind: 'COURSE', attemptsLeft: 0, questions: [], nextAttemptAt: expect.any(String), last: { missed: [{ text: questions[0]?.text, article: { title: 'Trabajar sin conexión en la obra' } }, {}, {}, {}] } });
    await expect(answerExam(bruno, id, { number: 1, attempt: 4, answers: [] })).rejects.toMatchObject({ status: 409, code: 'EXAM_ATTEMPTS_EXHAUSTED' });

    await answerExam(ana, id, { number: 1, attempt: 1, answers: rightAnswers(exam) });
    const { articles, finishedAt } = await readCourse(ana, id);
    expect(finishedAt).toBeNull();
    for (const article of articles) await completeArticle(ana, article.id, 1);
    expect(await readCourse(ana, id)).toMatchObject({ finishedAt: expect.any(String), exam: { passedAt: expect.any(String) } });
    expect((await readAcademy(ana)).courses.map(({ exam }) => exam !== null)).toEqual([true, false]);
  });

  // ADR-0177 §3: as `customer-learning-paths.ts` of the real API.
  it('gives the paths with how many of their courses were finished, and the certificate of a finished one', async () => {
    const walker = apiAs('ana-walks');
    for (const { id } of (await readCourse(walker, DEMO_COURSES[1]?.id ?? '')).articles) await completeArticle(walker, id, 1);
    const [long, short] = DEMO_LEARNING_PATHS as readonly [DemoLearningPath, DemoLearningPath];
    const { learningPaths } = await readAcademy(walker);
    expect(learningPaths.map(({ title, courseCount, completedCount, finishedAt }) => [title, courseCount, completedCount, finishedAt !== null])).toEqual([[long.title, 2, 1, false], [short.title, 1, 1, true]]);
    const path = await readLearningPath(walker, long.id);
    expect(path.courses.map(({ title }) => title)).toEqual(DEMO_COURSES.map(({ title }) => title));
    expect([path.givesCertificate, path.certificateLook !== null]).toEqual([true, true]);
    await expect(readLearningPath(walker, 'nothing')).rejects.toMatchObject({ status: 404, code: 'LEARNING_PATH_NOT_FOUND' });
    await expect(openCertificate(walker, long.id)).rejects.toMatchObject({ status: 404, code: 'CERTIFICATE_NOT_FOUND' });

    const first = DEMO_COURSES[0]?.id ?? '';
    await answerExam(walker, first, { number: 1, attempt: 1, answers: rightAnswers(DEMO_EXAMS.find(({ of }) => of === first) as DemoExam) });
    for (const { id } of (await readCourse(walker, first)).articles) await completeArticle(walker, id, 1);
    expect((await readAcademy(walker)).learningPaths.map(({ finishedAt }) => finishedAt !== null)).toEqual([true, true]);
    expect((await readCertificates(walker)).items.filter(({ kind }) => kind === 'PATH').map(({ id, examNumber }) => [id, examNumber])).toEqual([[long.id, null]]);
  });

  // ADR-0170 §7: as `customer-certificates.ts` of the real API gives them.
  it('gives a certificate of what was earned, with the name of the account, and issues it again with another', async () => {
    const [ana, renamed] = [apiAs('ana-certified'), new WidgetApi({ apiUrl: server.url, productKey: server.productKey, getToken: () => tokenFor('ana-certified', 'Ana Pérez') })];
    const [exam, course] = [DEMO_EXAMS.find(({ of }) => DEMO_ARTICLES.some((article) => article.id === of)) as DemoExam, DEMO_COURSES[1] as DemoCourse];
    expect((await readAcademy(ana)).certificateCount).toBe(0);
    expect([(await readCourse(ana, course.id)).givesCertificate, (await ana.article(exam.of)).givesCertificate, (await readExam(ana, exam.of)).hasCertificate]).toEqual([true, true, false]);
    await expect(openCertificate(ana, course.id)).rejects.toMatchObject({ status: 404, code: 'CERTIFICATE_NOT_FOUND' });

    for (const { id } of (await readCourse(ana, course.id)).articles) await completeArticle(ana, id, 1);
    // The latest is listed first, so the exam is passed at a later millisecond than the course was finished.
    const finishedAt = Date.now();
    await vi.waitUntil(() => Date.now() > finishedAt, { interval: 1 });
    expect((await answerExam(ana, exam.of, { number: 1, attempt: 1, answers: rightAnswers(exam) })).hasCertificate).toBe(true);
    expect((await readAcademy(ana)).certificateCount).toBe(2);
    expect((await readCertificates(ana)).items).toMatchObject([{ id: exam.of, kind: 'ARTICLE', academyName: DEMO_ACADEMY, examNumber: 1, annulledAt: null }, { id: course.id, kind: 'COURSE', title: course.title, examNumber: null, earnedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    const listedNames = async (api: WidgetApi) => (await readCertificates(api)).items.map(({ name }) => name);
    expect(await listedNames(ana)).toEqual(['Cliente de demostración', 'Cliente de demostración']);

    expect(await openCertificate(ana, course.id)).toMatchObject({ id: course.id, name: 'Cliente de demostración', currentName: 'Cliente de demostración' });
    expect(await openCertificate(renamed, course.id)).toMatchObject({ name: 'Cliente de demostración', currentName: 'Ana Pérez' });
    expect(await listedNames(renamed)).toEqual(['Ana Pérez', 'Cliente de demostración']); // the one that was issued keeps its name
    expect(await correctCertificate(renamed, course.id)).toMatchObject({ name: 'Ana Pérez', currentName: 'Ana Pérez' });

    expect((await control('/certificates/annul', { customer: 'ana-certified', id: course.id })).status).toBe(204);
    expect(await openCertificate(ana, course.id)).toMatchObject({ annulledAt: expect.any(String) });
    await expect(correctCertificate(ana, course.id)).rejects.toMatchObject({ status: 409, code: 'CERTIFICATE_ANNULLED' });
    expect((await readCertificates(apiAs('bruno'))).items).toEqual([]);
  });

  it('gives a public link of a certificate while its person and the product offer it, always the same one', async () => {
    const [customer, course] = ['ana-shares', DEMO_COURSES[1] as DemoCourse];
    const ana = apiAs(customer);
    const offers = async (offered: boolean) => expect((await control('/certificates/links', { customer, offered })).status).toBe(204);
    for (const { id } of (await readCourse(ana, course.id)).articles) await completeArticle(ana, id, 1);
    await expect(shareCertificate(ana, course.id, true)).rejects.toMatchObject({ status: 404, code: 'CERTIFICATE_NOT_FOUND' }); // it is issued by opening it
    expect((await openCertificate(ana, course.id)).publicLink).toEqual({ shared: false, url: null });
    const { publicLink } = await shareCertificate(ana, course.id, true);
    expect(publicLink).toEqual({ shared: true, url: expect.stringMatching(/^https:\/\/academia\.example\.com\/v1\/public\/certificates\/[\w-]{43}$/) });
    expect((await shareCertificate(ana, course.id, false)).publicLink).toEqual({ shared: false, url: null });
    expect((await shareCertificate(ana, course.id, true)).publicLink).toEqual(publicLink);

    await offers(false);
    expect((await openCertificate(ana, course.id)).publicLink).toEqual({ shared: true, url: null });
    expect((await shareCertificate(ana, course.id, false)).publicLink).toBeNull();
    await expect(shareCertificate(ana, course.id, true)).rejects.toMatchObject({ status: 409, code: 'CERTIFICATE_LINK_NOT_OFFERED' });
    await offers(true);

    await shareCertificate(ana, course.id, true);
    await control('/certificates/annul', { customer, id: course.id });
    expect((await openCertificate(ana, course.id)).publicLink).toEqual(publicLink);
    expect((await shareCertificate(ana, course.id, false)).publicLink).toBeNull();
    await expect(shareCertificate(ana, course.id, true)).rejects.toMatchObject({ status: 409, code: 'CERTIFICATE_ANNULLED' });
  });

  const follower = (): WidgetApi => new WidgetApi({ apiUrl: server.url, productKey: server.productKey, getToken: () => tokenFor('boss', undefined, true) });

  it('says what the people of the company did, by name and by pages, only to whoever follows them', async () => {
    const [ana, boss] = [apiAs('ana'), follower()];
    expect([(await readAcademy(ana)).companyProgress, (await readAcademy(boss)).companyProgress]).toEqual([false, true]);
    const { total, items, nextCursor } = await readCompanyPeople(boss);
    expect([total, nextCursor, items.map(({ name }) => name)]).toEqual([DEMO_PEOPLE.length, null, DEMO_PEOPLE.map(({ name }) => name)]);
    expect(items[0]).toEqual({ id: DEMO_PEOPLE[0]?.id, name: 'Andrea Muñoz', learningPathCount: 2, courseCount: 2, articleCount: 7, examCount: 2, lastAt: '2026-12-22T15:00:00.000Z' });
    const first = await boss.request((client) => client.customerCompanyProgressPeople({ limit: 4 }));
    const rest = await readCompanyPeople(boss, first.nextCursor ?? '');
    expect([first.items.length, [...first.items, ...rest.items], rest.nextCursor]).toEqual([4, items, null]);

    const walker = items.find(({ name }) => name === 'Íñigo Paredes')?.id ?? '';
    expect(await readCompanyPerson(boss, walker)).toMatchObject({ name: 'Íñigo Paredes', learningPaths: [], courses: [{ title: DEMO_COURSES[0]?.title, completedAt: null, passedAt: '2026-11-30T15:00:00.000Z' }], articles: [{ completedAt: '2026-11-30T15:00:00.000Z' }, {}, {}] });
    await expect(readCompanyPerson(boss, 'nobody')).rejects.toMatchObject({ status: 404, code: 'COMPANY_PERSON_NOT_FOUND' });
    for (const read of [() => readCompanyPeople(ana), () => readCompanyPerson(ana, walker)]) await expect(read()).rejects.toMatchObject({ status: 403, code: 'COMPANY_PROGRESS_NOT_ALLOWED' });
  });

  it('says who of them did each course and each article, the paths first, then the courses, each kind by title', async () => {
    const [ana, boss] = [apiAs('ana'), follower()];
    const { items } = await readCompanySubjects(boss);
    expect(items.map(({ kind, title, completedCount, passedCount }) => [kind, title, completedCount, passedCount])).toEqual([
      ['PATH', 'De la obra al presupuesto', 1, 0],
      ['PATH', 'Solo presupuestos', 2, 0],
      ['COURSE', 'Presupuestos de principio a fin', 2, 0],
      ['COURSE', 'Primeros pasos en la obra', 1, 2],
      ['ARTICLE', 'Cambiar los datos de facturación', 2, 2],
      ['ARTICLE', 'Cómo leer el avance financiero', 1, 0],
      ['ARTICLE', 'Crear un presupuesto desde una plantilla', 2, 0],
      ['ARTICLE', 'Exportar un presupuesto a Excel sin perder los decimales', 2, 0],
      ['ARTICLE', 'Instalar la aplicación en tu teléfono', 4, 0],
      ['ARTICLE', 'Recuperar el acceso a la aplicación', 3, 0],
      ['ARTICLE', 'Subir el libro de obra desde el celular', 1, 0],
      ['ARTICLE', 'Trabajar sin conexión en la obra', 2, 0],
    ]);
    const [, , , start] = items;
    expect(start).toEqual({ kind: 'COURSE', id: DEMO_COURSES[0]?.id, title: DEMO_COURSES[0]?.title, completedCount: 1, passedCount: 2, lastAt: '2026-12-18T15:00:00.000Z' });
    expect(await readCompanySubject(boss, start?.id ?? '')).toEqual({
      ...start,
      items: [
        { id: DEMO_PEOPLE[0]?.id, name: 'Andrea Muñoz', completedAt: '2026-12-18T15:00:00.000Z', passedAt: '2026-12-18T15:00:00.000Z' },
        { id: DEMO_PEOPLE[5]?.id, name: 'Íñigo Paredes', completedAt: null, passedAt: '2026-11-30T15:00:00.000Z' },
      ],
      nextCursor: null,
    });

    const popular = items.find(({ completedCount }) => completedCount === 4)?.id ?? '';
    const everybody = await readCompanySubject(boss, popular);
    const first = await boss.request((client) => client.customerCompanyProgressSubject(popular, { limit: 3 }));
    const rest = await readCompanySubject(boss, popular, first.nextCursor ?? '');
    expect([first.items.length, [...first.items, ...rest.items], rest.nextCursor]).toEqual([3, everybody.items, null]);
    await expect(readCompanySubject(boss, 'nothing')).rejects.toMatchObject({ status: 404, code: 'COMPANY_SUBJECT_NOT_FOUND' });
    for (const read of [() => readCompanySubjects(ana), () => readCompanySubject(ana, popular)]) await expect(read()).rejects.toMatchObject({ status: 403, code: 'COMPANY_PROGRESS_NOT_ALLOWED' });
  });

  it('refuses a token for another product', async () => {
    await expect(apiAs('ana', 'another-product').listMyTickets()).rejects.toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED' });
  });

  it('refuses tokens issued before a revocation, so the widget must ask the host again', async () => {
    let calls = 0;
    const api = new WidgetApi({ apiUrl: server.url, productKey: server.productKey, getToken: () => ((calls += 1), tokenFor('ana')) });
    await api.listMyTickets();
    await control('/revoke-tokens');
    await expect(api.listMyTickets()).resolves.toMatchObject({ items: [] });
    expect(calls).toBe(2);
  });

  // ADR-0116 §2, §5 and §9: the group's widget, as the real API answers it.
  describe('for a product group', () => {
    const groupAs = (customer: string) => new WidgetApi({ apiUrl: server.url, groupKey: server.groupKey, getToken: () => tokenFor(customer) });
    const [facturas, app] = DEMO_ALIASES;

    it('answers the group\'s aliases and appearance, and refuses the product\'s topics or both keys at once', async () => {
      const ana = groupAs('ana');
      expect((await ana.listAliases()).items.map((alias) => alias.label)).toEqual(['Facturas', 'App de obra']);
      await expect(ana.listTopics()).rejects.toMatchObject({ status: 422, code: 'TOPICS_REQUIRE_PRODUCT_KEY' });
      await expect(apiAs('ana').listAliases()).rejects.toMatchObject({ status: 401 });
      const appearance = createClient({ baseUrl: server.url, groupKey: server.groupKey, auth: { type: 'bearer', getToken: () => 'unused' } });
      expect(await appearance.widgetAppearanceLoad()).toMatchObject({ appearance: { productName: GROUP_NAME } });
      const both = await fetch(`${server.url}/v1/me/tickets`, { headers: { authorization: `Bearer ${await tokenFor('ana')}`, 'product-key': server.productKey, 'group-key': server.groupKey } });
      expect(both.status).toBe(401);
    });

    it('answers its academy by alias, without a name', async () => {
      const { name, sections } = await readAcademy(groupAs('ana'));
      expect([name, ...sections.map(({ id, label, articleCount }) => [id, label, articleCount])]).toEqual([null, [facturas?.id, 'Facturas', 2], [app?.id, 'App de obra', 7]]);
      expect(await readSection(groupAs('ana'), app?.id ?? '')).toMatchObject({ label: 'App de obra', topics: [{ depth: 1 }, { depth: 1 }] });
    });

    it('opens a request through an alias, with a topic under it only, and lists it with the alias label', async () => {
      const ana = groupAs('ana');
      const child = app?.topics.find((topic) => topic.depth === 2)?.id;
      await expect(ana.openTicket({ body: 'Hola' })).rejects.toMatchObject({ status: 422, code: 'INVALID_TICKET_DATA' });
      await expect(ana.openTicket({ body: 'Hola', aliasId: facturas?.id, topicId: child })).rejects.toMatchObject({ status: 422, code: 'TOPIC_NOT_AVAILABLE' });
      await expect(apiAs('ana').openTicket({ body: 'Hola', aliasId: app?.id })).rejects.toMatchObject({ status: 422, code: 'ALIAS_NOT_AVAILABLE' });
      const opened = await ana.openTicket({ body: 'Hola', aliasId: app?.id, topicId: child });
      expect((await ana.listMyTickets()).items.map((item) => [item.id, item.aliasLabel])).toEqual([[opened.id, 'App de obra']]);
    });
  });
});

describe('the academy of the demo customer', () => {
  it('has a course with a section done, one half way and one not begun, and a course without sections (ADR-0177 §2)', async () => {
    // Its own server, seeded as `pnpm dev` starts it; the helpers read `server`.
    const unseeded = server;
    server = await startDevServer({ port: 0, api: { kind: 'fake', seed: true } });
    try {
      const { courses, current } = await readAcademy(apiAs('demo-customer'));
      expect(current?.sections.map(({ articleIds, completedCount }) => [completedCount, articleIds.length])).toEqual([[1, 1], [1, 2], [0, 1]]);
      expect(current?.sections.flatMap(({ articleIds }) => articleIds)).toEqual(current?.articles.map(({ id }) => id));
      expect((await readCourse(apiAs('demo-customer'), courses[1]?.id ?? '')).sections).toEqual([]);
    } finally {
      await server.close();
      server = unseeded;
    }
  });
});
