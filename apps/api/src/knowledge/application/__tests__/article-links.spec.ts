import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleNotAllowedError } from '../../domain/article.errors.js';
import type { SuggestableArticle } from '../../domain/article.repository.js';
import { Article } from '../../domain/article.js';
import { AcademyPages } from '../academy-pages.js';
import { ListArticleLinks } from '../article-links.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import type { ArticleSearchText } from '../ports/article-search.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const [ACCESS, BILLING] = ['00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000c2'];
const agent = (membership: Partial<Pick<Extract<ActorRef, { type: 'AGENT' }>, 'memberships' | 'knowledgeMemberships'>>): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [], ...membership });
const desk = (role: ProductRole, productId = PRODUCT): ActorRef => agent({ memberships: [{ productId, role }] });
const dojo = (role: KnowledgeRole): ActorRef => agent({ knowledgeMemberships: [{ productId: PRODUCT, role }] });

/** ADR-0170 §4, §8: «Insertar artículo»: the articles an agent may link in a reply, each with the address that opens it in the academy of the product. */
describe('ListArticleLinks', () => {
  let articles: InMemoryArticleRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let active: boolean;
  let searches: ArticleSearchText[];
  let found: readonly SuggestableArticle[];
  let links: ListArticleLinks;
  const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: desk('PRODUCT_ADMIN') });

  const published = async (title: string, topicIds: readonly string[], productId = PRODUCT): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: { title, summary: `Sobre ${title}`, text: 'Los pasos', topicIds, language: 'es' } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article.id;
  };
  const academyAt = async (academyUrl: string | null, productId = PRODUCT): Promise<void> => {
    const current = await settings.of(productId);
    expectOk(current.change({ academyUrl }, ctx()));
    expectOk(await settings.save(current));
  };
  const list = async (query: Partial<{ actor: ActorRef; productId: string; text: string; topicId: string | null }> = {}) => links.execute({ actor: desk('AGENT'), productId: PRODUCT, text: '', topicId: null, ...query });

  beforeEach(() => {
    articles = new InMemoryArticleRepository();
    settings = new InMemoryKnowledgeSettingsRepository();
    active = true;
    searches = [];
    found = [];
    links = new ListArticleLinks({
      articles,
      pages: new AcademyPages({ settings, portals: new InMemoryAcademyPortalRepository(), owners: { groupsWith: () => Promise.resolve([]) }, domains: [] }),
      products: { findMany: (ids) => Promise.resolve(ids.map((id) => ({ id, name: 'Obra Pro', active }))) },
      topics: { topicsOf: (productId) => Promise.resolve([[ACCESS, 'Acceso'], [BILLING, 'Facturas']].map(([id = '', name = '']) => ({ id, productId, name, parentTopicId: null, depth: 1, archived: false }))) },
      search: { find: (query) => (searches.push(query), Promise.resolve(found)) },
      policy: new KnowledgeAccessPolicy(),
      clock,
    });
  });

  it('gives what the product publishes, that of the topic of the ticket first, each with its address in the academy', async () => {
    await academyAt('https://app.example.com/academia');
    const [invoice, key] = [await published('Bajar una factura', [BILLING]), await published('Cambiar la clave', [ACCESS])];
    await published('De otro producto', [], OTHER);
    expect(expectOk(await list({ productId: PRODUCT.toUpperCase(), topicId: ACCESS }))).toEqual([
      { id: key, title: 'Cambiar la clave', summary: 'Sobre Cambiar la clave', language: 'es', translations: [], url: `https://app.example.com/academia?tasuke-article=${key}`, matchesTopic: true },
      { id: invoice, title: 'Bajar una factura', summary: 'Sobre Bajar una factura', language: 'es', translations: [], url: `https://app.example.com/academia?tasuke-article=${invoice}`, matchesTopic: false },
    ]);
    expect(searches).toEqual([]);
  });

  it('says what it is called in each language, with the one address for all (ADR-0172 §7)', async () => {
    await academyAt('https://app.example.com/academia');
    const id = await published('Cambiar la clave', [ACCESS]);
    const article = (await articles.findById(id)).unwrap();
    expectOk(article.saveTranslation('en', { title: 'Change the password', summary: 'About it', text: 'The steps' }, ctx()));
    expectOk(article.publishTranslation('en', { original: 1, changeMatters: false }, ctx()));
    expectOk(await articles.save(article));
    expect(expectOk(await list())).toEqual([
      expect.objectContaining({ id, title: 'Cambiar la clave', language: 'es', translations: [{ language: 'en', title: 'Change the password', summary: 'About it' }], url: `https://app.example.com/academia?tasuke-article=${id}` }),
    ]);
  });

  it('looks for what the agent writes, in the order the search gives', async () => {
    await academyAt('https://app.example.com/academia');
    await published('Bajar una factura', [BILLING]);
    await published('Cambiar la clave', [ACCESS]);
    found = [...(await articles.listPublished(PRODUCT))].sort((a, b) => a.title.localeCompare(b.title));
    expect(expectOk(await list({ text: '  clave ', topicId: ACCESS })).map(({ title, matchesTopic }) => [title, matchesTopic])).toEqual([['Bajar una factura', false], ['Cambiar la clave', true]]);
    expect(searches).toEqual([{ productIds: [PRODUCT], text: 'clave', at: clock.now() }]);
  });

  it('gives none while nobody said where the academy is, or while the product is off: the link would open nothing', async () => {
    await published('Cambiar la clave', [ACCESS]);
    expect(expectOk(await list())).toEqual([]);
    await academyAt('https://app.example.com/academia');
    expect(expectOk(await list())).toHaveLength(1);
    active = false;
    expect(expectOk(await list())).toEqual([]);
    expect(expectOk(await list({ text: 'clave' }))).toEqual([]);
    expect(searches).toEqual([]);
  });

  it.each<[string, ActorRef, boolean]>([
    ['an agent of the product', desk('AGENT'), true],
    ['who only reads its tickets', desk('VIEWER'), true],
    ['an author of its articles', dojo('AUTHOR'), true],
    ['an agent of another product', desk('PRODUCT_ADMIN', OTHER), false],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false }, false],
    ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: ANA, scopes: [] }, false],
  ])('is for whoever may read them: %s', async (_name, actor, allowed) => {
    await academyAt('https://app.example.com/academia');
    await published('Cambiar la clave', [ACCESS]);
    if (allowed) expect(expectOk(await list({ actor }))).toHaveLength(1);
    else expectErr(await list({ actor }), ArticleNotAllowedError);
  });
});
