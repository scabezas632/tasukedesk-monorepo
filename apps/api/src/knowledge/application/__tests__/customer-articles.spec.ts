import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ok } from '../../../shared/kernel/result.js';
import { ArticleImageNotFoundError } from '../../domain/article-image.errors.js';
import { ArticleVideoNotFoundError } from '../../domain/article-video.errors.js';
import { newArticleVideo } from '../../domain/article-video.js';
import { ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import type { ArticleContent } from '../../domain/article.js';
import { Exam } from '../../domain/exam.js';
import { GetCustomerArticle, ReadCustomerArticleImage, SuggestArticles, WatchCustomerArticleVideo } from '../customer-articles.js';
import type { CustomerArticlesDeps } from '../customer-articles.js';
import { ArticleTermIndex } from '../article-term-index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const FOREIGN_PRODUCT = '00000000-0000-7000-8000-0000000000ac';
const GROUP = '00000000-0000-7000-8000-0000000000b1';
const ALIAS = '00000000-0000-7000-8000-0000000000b2';
const ACCESS = '00000000-0000-7000-8000-0000000000c1';
const PASSWORDS = '00000000-0000-7000-8000-0000000000c2';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const ANA = '00000000-0000-7000-8000-0000000000e1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };

/** ADR-0170 §2, §4: the articles a customer is offered before a ticket, and what they read of one. */
describe('the articles of a customer', () => {
  let articles: InMemoryArticleRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
  let progress: InMemoryLearningProgressStore;
  let videos: InMemoryArticleVideoRepository;
  const captions = new InMemoryArticleCaptionsRepository();
  let exams: InMemoryExamRepository;
  let deps: CustomerArticlesDeps;
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } });

  const published = async (overrides: Partial<ArticleContent> = {}, productId = PRODUCT): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: { title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Abre **tu perfil**.', topicIds: [ACCESS], language: 'es', ...overrides } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article.id;
  };
  const change = async (id: string, action: (article: Article) => void): Promise<void> => {
    const article = (await articles.findById(id)).unwrap();
    action(article);
    expectOk(await articles.save(article));
  };
  /** The article is published in English too. */
  const translate = (id: string, { title = 'Change the password', changeMatters = false } = {}): Promise<void> =>
    change(id, (article) => {
      expectOk(article.saveTranslation('en', { title, summary: 'The steps.', text: `Open **your profile** (${title}).` }, ctx()));
      expectOk(article.publishTranslation('en', { original: article.published?.number ?? 0, changeMatters }, ctx()));
    });
  const turn = async (on: boolean, productId = PRODUCT): Promise<void> => {
    const current = await settings.of(productId);
    expectOk(current.change({ suggestsArticles: on }, ctx()));
    expectOk(await settings.save(current));
  };
  const suggest = async (query: { topicId?: string; text?: string; aliasId?: string }, actor: ActorRef = customer) => (await new SuggestArticles(deps).execute({ actor, ...query })).map((article) => article.id);

  beforeEach(async () => {
    articles = new InMemoryArticleRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    progress = new InMemoryLearningProgressStore();
    videos = new InMemoryArticleVideoRepository();
    exams = new InMemoryExamRepository();
    deps = {
      articles,
      settings,
      clock,
      terms: new ArticleTermIndex(articles),
      topics: {
        topicsOf: (productId) =>
          Promise.resolve([
            { id: ACCESS, productId, name: 'Acceso', parentTopicId: null, depth: 1, archived: false },
            { id: PASSWORDS, productId, name: 'Claves', parentTopicId: ACCESS, depth: 2, archived: false },
          ]),
      },
      customers: new FakeKnowledgeCustomers({ productIds: [PRODUCT, OTHER_PRODUCT], aliases: [{ id: ALIAS, label: 'Entrar', productId: OTHER_PRODUCT, topicId: ACCESS }] }),
    };
    await turn(true);
  });

  describe('suggested before a ticket', () => {
    it('are those of the topic and the ones above it, with what is published of each and nothing else', async () => {
      const id = await published();
      await change(id, (article) => expectOk(article.saveDraft({ title: 'Sin publicar', summary: '', text: '', topicIds: [], language: 'en' }, ctx())));
      await published({ topicIds: [] });
      expect(await new SuggestArticles(deps).execute({ actor: customer, topicId: PASSWORDS.toUpperCase() })).toEqual([{ id, title: 'Cambiar la clave', summary: 'Los pasos.', language: 'es' }]);
    });

    it('are none while the product has them off, and the articles are not even read', async () => {
      await published();
      await turn(false);
      deps = { ...deps, articles: new Proxy(articles, { get: () => () => { throw new Error('The articles were read'); } }) };
      expect(await suggest({ topicId: ACCESS, text: 'cambiar la clave' })).toEqual([]);
    });

    it('never come from another product, a draft or an archived article', async () => {
      await published({}, OTHER_PRODUCT);
      const archived = await published();
      await change(archived, (article) => expectOk(article.archive(ctx())));
      expectOk(await articles.save(expectOk(Article.create({ productId: PRODUCT, content: { title: 'Cambiar la clave', summary: '', text: '', topicIds: [ACCESS], language: 'es' } }, ctx()))));
      expect(await suggest({ topicId: ACCESS, text: 'cambiar la clave' })).toEqual([]);
    });

    it('stop being offered the day after their review (ADR-0170 §3)', async () => {
      const id = await published();
      clock.advance({ minutes: 182 * 24 * 60 + 11 * 60 + 59 }); // 2027-06-24, 23:59
      expect(await suggest({ topicId: ACCESS })).toEqual([id]);
      clock.advance({ minutes: 1 });
      expect(await suggest({ topicId: ACCESS })).toEqual([]);
      expect(expectOk(await new GetCustomerArticle({ ...deps, settings, progress, videos, captions, exams }).execute({ actor: customer, articleId: id })).id).toBe(id); // still readable
    });

    it('come from the product of the alias a customer of a group chose, and start with its topic', async () => {
      await turn(true, OTHER_PRODUCT);
      const id = await published({}, OTHER_PRODUCT);
      await published();
      expect(await suggest({ aliasId: ALIAS }, ofGroup)).toEqual([id]);
      expect(await suggest({ topicId: ACCESS }, ofGroup)).toEqual([]);
    });

    it('are refined with what the customer writes, reading each published text once', async () => {
      const [other, exact] = [await published({ title: 'Invitar a alguien' }), await published({ title: 'Otra cosa', text: 'Si no llega el correo de verificación, revisa el spam.' })];
      expect(await suggest({ topicId: ACCESS, text: 'no me llega el correo de verificacion' })).toEqual([exact, other]);
      expect(articles.textsRead).toHaveLength(2);
      await suggest({ topicId: ACCESS, text: 'correo' });
      expect(articles.textsRead).toHaveLength(2);
      await change(other, (article) => {
        expectOk(article.saveDraft({ title: 'Invitar a alguien', summary: 'Los pasos.', text: 'Llega un correo de verificación al correo nuevo, sin spam.', topicIds: [ACCESS], language: 'es' }, ctx()));
        expectOk(article.publish(ctx()));
      });
      await suggest({ topicId: ACCESS, text: 'correo' });
      expect(articles.textsRead).toHaveLength(3); // only what was published again
    });

    it('are told of in the language of the form, or else in the original one, and found by what they say in any (ADR-0172 §2, §7)', async () => {
      const [both, one] = [await published(), await published({ title: 'Invitar a alguien' })];
      await translate(both);
      const offered = async (language: 'es' | 'en' | undefined, text?: string) => (await new SuggestArticles(deps).execute({ actor: customer, topicId: ACCESS, text, language })).map((article) => [article.id, article.title, article.language]);
      expect(await offered('en')).toEqual([[both, 'Change the password', 'en'], [one, 'Invitar a alguien', 'es']]);
      expect(await offered('es', 'password')).toEqual([[both, 'Cambiar la clave', 'es'], [one, 'Invitar a alguien', 'es']]);
      expect((await offered(undefined, 'password'))[0]).toEqual([both, 'Cambiar la clave', 'es']);
    });

    it('do not need the texts of the articles while nothing is written', async () => {
      await published();
      await suggest({ topicId: ACCESS, text: ' ¿? ' });
      expect(articles.textsRead).toEqual([]);
    });
  });

  describe('opened', () => {
    const read = (articleId: string, actor: ActorRef = customer, language?: 'es' | 'en') => new GetCustomerArticle({ ...deps, settings, progress, videos, captions, exams }).execute({ actor, articleId, language });

    it('says in which section of the academy it is: the topic nothing contains, or what no topic leads to, which has no name', async () => {
      expect(expectOk(await read(await published({ topicIds: [PASSWORDS] }))).section).toEqual({ id: ACCESS, label: 'Acceso' });
      expect(expectOk(await read(await published({ topicIds: [] }))).section).toEqual({ id: 'other', label: null });
    });

    it('says for a group the alias that leads to it, and none when the academy offers it nowhere', async () => {
      const id = await published({}, OTHER_PRODUCT);
      expect(expectOk(await read(id, ofGroup)).section).toEqual({ id: ALIAS, label: 'Entrar' });
      expect(expectOk(await read(await published({ topicIds: [] }, OTHER_PRODUCT), ofGroup)).section).toBeNull();
    });

    it('says what is published, and nothing of who wrote it', async () => {
      const id = await published();
      expect(expectOk(await read(id.toUpperCase()))).toEqual({ id, title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Abre **tu perfil**.', language: 'es', languages: ['es'], number: 1, minutes: 1, completion: null, exam: null, givesCertificate: false, video: null, screen: null, section: { id: ACCESS, label: 'Acceso' } });
    });

    it('is in the language they read, says which others there are, and is the original without the one they ask for (ADR-0172 §2, §3)', async () => {
      const id = await published();
      expect(expectOk(await read(id, customer, 'en'))).toMatchObject({ title: 'Cambiar la clave', language: 'es', languages: ['es'] });
      await translate(id);
      expect(expectOk(await read(id, customer, 'en'))).toMatchObject({ title: 'Change the password', summary: 'The steps.', text: 'Open **your profile** (Change the password).', language: 'en', languages: ['es', 'en'], number: 2 });
      for (const language of ['es', undefined] as const) expect(expectOk(await read(id, customer, language))).toMatchObject({ title: 'Cambiar la clave', language: 'es', languages: ['es', 'en'], number: 1 });
      await change(id, (article) => expectOk(article.withdrawTranslation('en', ctx())));
      expect(expectOk(await read(id, customer, 'en'))).toMatchObject({ language: 'es', languages: ['es'] });
    });

    it('leads to the screen it explains, as the language they read names it (ADR-0189)', async () => {
      const [es, en] = [{ name: 'Documentos', url: 'https://app.example.test/es' }, { name: 'Documents', url: 'https://app.example.test/en' }];
      const id = await published();
      await translate(id);
      await change(id, (article) => {
        expectOk(article.saveDraft({ ...(article.published?.content as ArticleContent), screen: es }, ctx()));
        expectOk(article.publish(ctx()));
      });
      expect([expectOk(await read(id)).screen, expectOk(await read(id, customer, 'en')).screen]).toEqual([es, null]);
      await change(id, (article) => {
        expectOk(article.saveTranslation('en', { title: 'Change the password', summary: 'The steps.', text: 'Open **your profile**.', screen: en }, ctx()));
        expectOk(article.publishTranslation('en', { original: 2 }, ctx()));
      });
      expect(expectOk(await read(id, customer, 'en')).screen).toEqual(en);
    });

    it('shows its video with how long it lasts, the same in every language (ADR-0179 §1), and how long all of it takes (ADR-0178 §1)', async () => {
      const video = expectOk(newArticleVideo({ productId: PRODUCT, duration: 95, versions: [{ quality: '720p', width: 1280, height: 720, size: 10 }] }, ctx()));
      await videos.add(video);
      await videos.markReady(video.id, clock.now());
      const id = await published({ video: { id: video.id, coverId: PRODUCT } });
      const shown = { video: { id: video.id, coverId: PRODUCT, duration: 95, captions: [] }, minutes: 2 };
      expect(expectOk(await read(id))).toMatchObject(shown);
      await change(id, (article) => {
        expectOk(article.saveTranslation('en', { title: 'Change it', summary: 'The steps.', text: 'Open it.' }, ctx()));
        expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
      });
      expect(expectOk(await read(id, customer, 'en'))).toMatchObject({ language: 'en', ...shown });
      expect(expectOk(await read(await published({ text: 'palabra '.repeat(400), video: { id: video.id, coverId: null } }))).minutes).toBe(4);
    });

    it('says when they completed it, and that it changed since (ADR-0170 §5)', async () => {
      const id = await published();
      const at = clock.now();
      await progress.complete({ id: ids.next(), contactId: ANA, productId: PRODUCT, articleId: id, number: 1, at });
      expect(expectOk(await read(id))).toMatchObject({ number: 1, completion: { completedAt: at, updated: false } });
      await change(id, (article) => {
        expectOk(article.saveDraft({ title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Abre **tu cuenta**.', topicIds: [ACCESS], language: 'es' }, ctx()));
        expectOk(article.publish(ctx(), { changeMatters: true }));
      });
      expect(expectOk(await read(id, ofGroup))).toMatchObject({ number: 2, completion: { completedAt: at, updated: true } });
    });

    it('says the exam that completes it, while it is on, that they passed it, and whether that gives a certificate (ADR-0170 §6, §7)', async () => {
      const id = await published();
      const exam = Exam.initial({ kind: 'ARTICLE', id, productId: PRODUCT });
      const question = { id: FILE, kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: null };
      const write = async (enabled: boolean, certificate = false): Promise<void> => {
        const current = (await exams.findById(id)).unwrapOr(exam);
        expectOk(current.change({ enabled, passMark: 60, attemptsPerDay: 3, shuffled: false, certificate, questions: [question] }, ctx()));
        expectOk(await exams.save(current));
      };
      await write(true);
      expect(expectOk(await read(id)).exam).toEqual({ questionCount: 1, passMark: 60, passedAt: null });
      const at = clock.now();
      await progress.pass({ id: ids.next(), contactId: ANA, productId: PRODUCT, examId: id, number: 1, at });
      expect(expectOk(await read(id)).exam).toEqual({ questionCount: 1, passMark: 60, passedAt: at });
      const gives = async () => expectOk(await read(id)).givesCertificate;
      await write(true, true);
      expect(await gives()).toBe(false); // the academy has no name yet (§8)
      const current = await settings.of(PRODUCT);
      expectOk(current.change({ academyName: 'Academia' }, ctx()));
      expectOk(await settings.save(current));
      expect(await gives()).toBe(true);
      await write(true);
      expect(await gives()).toBe(false);
      await write(false, true);
      expect(expectOk(await read(id))).toMatchObject({ exam: null, givesCertificate: false });
    });

    it('is read whether the product suggests articles or not: that it is published is all it takes', async () => {
      const id = await published();
      await turn(false);
      expect(expectOk(await read(id)).id).toBe(id);
    });

    it.each<[string, () => Promise<[string, ActorRef?]>]>([
      ['one that does not exist', () => Promise.resolve([FILE])],
      ['what is not an id', () => Promise.resolve(['nada'])],
      ['one of another product', async () => [await published({}, OTHER_PRODUCT)]],
      ['one that is archived', async () => {
        const id = await published();
        await change(id, (article) => expectOk(article.archive(ctx())));
        return [id];
      }],
      ['one asked for by an agent', async () => [await published(), { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }]],
      ['one of a product that is not in the group', async () => [await published({}, FOREIGN_PRODUCT), ofGroup]],
    ])('is the same not found for %s', async (_name, given) => {
      expectErr(await read(...(await given())), ArticleNotFoundError);
    });

    it('is read from a group when any of its products published it', async () => {
      for (const id of [await published(), await published({}, OTHER_PRODUCT)]) expect(expectOk(await read(id, ofGroup)).id).toBe(id);
    });
  });

  describe('their images and videos', () => {
    const asked: string[] = [];
    const showing = <T>(given: T) => ({
      published: (tenantId: string, productId: string, fileId: string) => {
        asked.push(`${tenantId}/${productId}/${fileId}`);
        return Promise.resolve(Ok(given));
      },
    });
    const image = (articleId: string, actor: ActorRef) => new ReadCustomerArticleImage({ ...deps, images: showing({ size: 1, content: Readable.from([Uint8Array.of(1)]) }) }).execute({ actor, articleId, imageId: FILE });
    const video = (articleId: string, actor: ActorRef) => new WatchCustomerArticleVideo({ ...deps, videos: showing({ id: FILE, duration: 1, versions: [] }) }).execute({ actor, articleId, videoId: FILE });
    beforeEach(() => void asked.splice(0));

    it('are those that the product of the article publishes', async () => {
      const [own, other] = [await published(), await published({}, OTHER_PRODUCT)];
      expectOk(await image(own, customer));
      expectOk(await image(other, ofGroup));
      expectOk(await video(own, customer));
      expectOk(await video(other, ofGroup));
      const both = [`${TEST_TENANT_ID}/${PRODUCT}/${FILE}`, `${TEST_TENANT_ID}/${OTHER_PRODUCT}/${FILE}`];
      expect(asked).toEqual([...both, ...both]);
    });

    it('are not found without an article the customer reads', async () => {
      const archived = await published();
      await change(archived, (article) => expectOk(article.archive(ctx())));
      for (const [articleId, actor] of [[await published({}, OTHER_PRODUCT), customer], [await published({}, FOREIGN_PRODUCT), ofGroup], [archived, customer], [FILE, customer], ['nada', customer]] as const) {
        expectErr(await image(articleId, actor), ArticleImageNotFoundError);
        expectErr(await video(articleId, actor), ArticleVideoNotFoundError);
      }
      expect(asked).toEqual([]);
    });
  });
});
