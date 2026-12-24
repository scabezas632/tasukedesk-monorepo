import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import { ArticleImageNotFoundError } from '../../domain/article-image.errors.js';
import { ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import type { ArticleContent } from '../../domain/article.js';
import { GetCustomerArticle, ReadCustomerArticleImage, SuggestArticles } from '../customer-articles.js';
import type { CustomerArticlesDeps } from '../customer-articles.js';
import { ArticleTermIndex } from '../article-term-index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const GROUP = '00000000-0000-7000-8000-0000000000b1';
const ALIAS = '00000000-0000-7000-8000-0000000000b2';
const ACCESS = '00000000-0000-7000-8000-0000000000c1';
const PASSWORDS = '00000000-0000-7000-8000-0000000000c2';
const IMAGE = '00000000-0000-7000-8000-0000000000f1';
const ANA = '00000000-0000-7000-8000-0000000000e1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };

/** ADR-0170 §2, §4: what a customer gets of the academy from the form of the widget. */
describe('the articles of a customer', () => {
  let articles: InMemoryArticleRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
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
  const turn = async (on: boolean, productId = PRODUCT): Promise<void> => {
    const current = await settings.of(productId);
    current.suggestArticles(on, ctx());
    expectOk(await settings.save(current));
  };
  const suggest = async (query: { topicId?: string; text?: string; aliasId?: string }, actor: ActorRef = customer) => (await new SuggestArticles(deps).execute({ actor, ...query })).map((article) => article.id);

  beforeEach(async () => {
    articles = new InMemoryArticleRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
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
      customers: {
        sourceOf: (actor, aliasId) => {
          if (actor.type !== 'CONTACT') return Promise.resolve(None);
          if ('productId' in actor) return Promise.resolve(aliasId === undefined ? Some({ productId: actor.productId }) : None);
          return Promise.resolve(aliasId === ALIAS ? Some({ productId: OTHER_PRODUCT, topicId: ACCESS }) : None);
        },
      },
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
      expect(expectOk(await new GetCustomerArticle(deps).execute({ actor: customer, articleId: id })).id).toBe(id); // still readable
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

    it('do not need the texts of the articles while nothing is written', async () => {
      await published();
      await suggest({ topicId: ACCESS, text: ' ¿? ' });
      expect(articles.textsRead).toEqual([]);
    });
  });

  describe('opened in the widget', () => {
    const read = (articleId: string, actor: ActorRef = customer, aliasId?: string) => new GetCustomerArticle(deps).execute({ actor, articleId, aliasId });

    it('says what is published, and nothing of who wrote it', async () => {
      const id = await published();
      expect(expectOk(await read(id.toUpperCase()))).toEqual({ id, title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Abre **tu perfil**.', language: 'es' });
    });

    it.each<[string, () => Promise<[string, ActorRef?, string?]>]>([
      ['one that does not exist', () => Promise.resolve([IMAGE])],
      ['what is not an id', () => Promise.resolve(['nada'])],
      ['one of another product', async () => [await published({}, OTHER_PRODUCT)]],
      ['one that is archived', async () => {
        const id = await published();
        await change(id, (article) => expectOk(article.archive(ctx())));
        return [id];
      }],
      ['one of a product that has them off', async () => {
        const id = await published();
        await turn(false);
        return [id];
      }],
      ['one asked for by an agent', async () => [await published(), { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }]],
      ['one asked for from a group without its alias', async () => [await published({}, OTHER_PRODUCT), ofGroup]],
    ])('is the same not found for %s', async (_name, given) => {
      await turn(true, OTHER_PRODUCT);
      expectErr(await read(...(await given())), ArticleNotFoundError);
    });

    it('is read through the alias of a group', async () => {
      await turn(true, OTHER_PRODUCT);
      const id = await published({}, OTHER_PRODUCT);
      expect(expectOk(await read(id, ofGroup, ALIAS)).id).toBe(id);
    });
  });

  describe('their images', () => {
    const asked: string[] = [];
    const images = {
      published: (tenantId: string, productId: string, imageId: string) => {
        asked.push(`${tenantId}/${productId}/${imageId}`);
        return Promise.resolve(Ok({ size: 1, content: Readable.from([Uint8Array.of(1)]) }));
      },
    };
    const read = (actor: ActorRef, aliasId?: string) => new ReadCustomerArticleImage({ ...deps, images }).execute({ actor, imageId: IMAGE, aliasId });
    beforeEach(() => void asked.splice(0));

    it('are those the product publishes, of the product of the customer', async () => {
      expectOk(await read(customer));
      expect(asked).toEqual([`${TEST_TENANT_ID}/${PRODUCT}/${IMAGE}`]);
    });

    it('are not found while the product has them off, nor without a product', async () => {
      await turn(false);
      expectErr(await read(customer), ArticleImageNotFoundError);
      expectErr(await read(ofGroup), ArticleImageNotFoundError);
      expect(asked).toEqual([]);
    });
  });
});
