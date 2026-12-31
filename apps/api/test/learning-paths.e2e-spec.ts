import { academyLearningPathSchema, academySchema, articleCompletionSchema, completerListSchema, courseCreatedSchema, learningPathCreatedSchema, learningPathListSchema, learningPathSavedSchema, learningPathSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { academyWorld } from './support/academy-world.js';
import { UNKNOWN, admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** ADR-0177 §3 through the real app: an editor puts courses of a product in order. */
describe('the paths of courses of a product (ADR-0177 §3)', () => {
  const { w, people, published } = academyWorld();
  let { editor, boss } = people();
  beforeEach(() => void ({ editor, boss } = people()));

  const COURSES = '/v1/knowledge/courses';
  const PATHS = '/v1/knowledge/learning-paths';
  const post = (path: string, body: object, who = editor) => w.as(w.http.post(path), who).send(body);
  const get = (path: string, who: Headers) => w.as(w.http.get(path), who);
  const publishedCourse = async (): Promise<string> => {
    const content = { productId: w.productA, title: 'Primeros pasos', description: 'Para empezar', articleIds: [await published()], certificate: false };
    const { id, version } = courseCreatedSchema.parse((await post(COURSES, content).expect(201)).body);
    await post(`${COURSES}/${id}/publish`, { expectedVersion: version }).expect(200);
    return id;
  };
  const content = { title: 'Empezar de cero', description: 'En orden', certificate: false };
  const created = async (courseIds: readonly string[]) => learningPathCreatedSchema.strict().parse((await post(PATHS, { productId: w.productA, ...content, courseIds }).expect(201)).body);
  const saved = async (path: string, body: object) => learningPathSavedSchema.strict().parse((await post(path, body).expect(200)).body).version;

  it('is put together, published, archived and restored, and never written over', async () => {
    const [first, second] = [await publishedCourse(), await publishedCourse()];
    const { id, version } = await created([second, first]);
    const change = () => w.as(w.http.put(`${PATHS}/${id}`), editor).send({ expectedVersion: version, ...content, courseIds: [first, second] });
    const changed = learningPathSavedSchema.parse((await change().expect(200)).body).version;
    expect(w.problem(await change().expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    const shown = await saved(`${PATHS}/${id}/publish`, { expectedVersion: changed });
    expect(learningPathSchema.strict().parse((await get(`${PATHS}/${id}`, boss).expect(200)).body)).toMatchObject({ status: 'PUBLISHED', courseIds: [first, second], certificate: false, language: 'es', translations: [] });
    expect(completerListSchema.strict().parse((await get(`${PATHS}/${id}/completions`, editor).expect(200)).body)).toMatchObject({ total: 0, items: [] });
    const archived = await saved(`${PATHS}/${id}/archive`, { expectedVersion: shown });
    expect(learningPathListSchema.strict().parse((await get(`${PATHS}?productId=${w.productA}`, editor).expect(200)).body).items).toEqual([
      { id, status: 'ARCHIVED', title: 'Empezar de cero', languages: ['es'], courseIds: [first, second], certificate: false, finishers: 0, updatedAt: expect.any(String) as unknown, updatedBy: { agentId: expect.any(String) as unknown, displayName: 'Edith Editor' } },
    ]);
    await saved(`${PATHS}/${id}/restore`, { expectedVersion: archived });
  });

  it('is walked by a customer and finished with the last article of its courses, late settling included', async () => {
    const [first, second] = [await publishedCourse(), await publishedCourse()];
    const { id, version } = await created([first, second]);
    await saved(`${PATHS}/${id}/publish`, { expectedVersion: version });
    const customer = await w.customer();
    const walked = async () => academyLearningPathSchema.strict().parse((await get(`/v1/me/learning-paths/${id}`, customer).expect(200)).body);
    expect(academySchema.strict().parse((await get('/v1/me/academy', customer).expect(200)).body).learningPaths).toMatchObject([{ id, courseCount: 2, completedCount: 0, finishedAt: null, courseIds: [first, second] }]);
    const complete = async (articleId: string) => articleCompletionSchema.parse((await w.as(w.http.put(`/v1/me/articles/${articleId}/completion`), customer).send({ number: 1 }).expect(200)).body);
    for (const course of (await walked()).courses) await complete((await w.as(w.http.get(`/v1/me/courses/${course.id}`), customer).expect(200)).body.articles[0].id as string);
    expect(await walked()).toMatchObject({ completedCount: 2, finishedAt: expect.any(String) as unknown });
    expect(completerListSchema.strict().parse((await get(`${PATHS}/${id}/completions`, editor).expect(200)).body).total).toBe(1);
  });

  it('gives a certificate of its own, and tells the company who finished it', async () => {
    await w.app.get(CreateCompany).execute({ actor: admin, name: 'Constructora Acme' });
    const course = await publishedCourse();
    const { id, version } = learningPathCreatedSchema.parse((await post(PATHS, { productId: w.productA, ...content, courseIds: [course], certificate: true }).expect(201)).body);
    await saved(`${PATHS}/${id}/publish`, { expectedVersion: version });
    await w.as(w.http.patch(`/v1/knowledge/products/${w.productA}/settings`), boss).send({ academyName: 'Academia', showsCompanyProgress: true }).expect(204);
    const customer = await w.customer({ companyScope: true, company: 'Constructora Acme' });
    const [article] = (await w.as(w.http.get(`/v1/me/courses/${course}`), customer).expect(200)).body.articles as Array<{ id: string }>;
    await w.as(w.http.put(`/v1/me/articles/${article?.id ?? ''}/completion`), customer).send({ number: 1 }).expect(200);
    expect((await w.as(w.http.put(`/v1/me/certificates/${id}`), customer).expect(200)).body).toMatchObject({ id, kind: 'PATH', title: 'Empezar de cero', examNumber: null });
    expect((await w.as(w.http.get('/v1/me/company-progress/subjects'), customer).expect(200)).body).toMatchObject({ items: [{ kind: 'PATH', id, completedCount: 1 }, { kind: 'COURSE', id: course }, { kind: 'ARTICLE' }] });
  });

  it('takes courses of its product only, and is told of only to who writes in it', async () => {
    const course = await publishedCourse();
    const { id } = await created([course]);
    expect(w.problem(await post(PATHS, { productId: w.productA, ...content, courseIds: [UNKNOWN] }).expect(422))).toMatchObject({ code: 'INVALID_LEARNING_PATH', field: 'courseIds', reason: 'INVALID' });
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) {
      expect(w.problem(await get(`${PATHS}?productId=${w.productA}`, outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      for (const asked of [`${PATHS}/${id}`, `${PATHS}/${id}/completions`]) expect(w.problem(await get(asked, outsider).expect(404)).code).toBe('LEARNING_PATH_NOT_FOUND');
    }
    for (const who of [await w.customer(), w.service(w.serviceKeyA)]) for (const asked of [`${PATHS}?productId=${w.productA}`, `${PATHS}/${id}`]) await get(asked, who).expect(401);
    await w.as(w.http.get(`/v1/knowledge/exams/learning-path/${id}`), editor).expect(422);
  });
});
