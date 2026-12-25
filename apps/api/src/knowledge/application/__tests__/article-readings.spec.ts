import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleReadingStore } from '../../../../test/fakes/in-memory-article-reading.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { EraseReader, LinkReadingsToTicket, ListReaderData, ListTicketReadings, READER_ERASED, RecordArticleReading } from '../article-readings.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GHOST, GROUP, ALIAS, EDITH, ANA, BETO, TICKET] = [id('aa'), id('ab'), id('af'), id('b1'), id('b2'), id('e0'), id('e1'), id('e2'), id('d1')];

const customer = (contactId = ANA, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const desk = (role: ProductRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const dojo = (role: KnowledgeRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: true, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });

/** ADR-0170 §4, §10: what a customer read, for the agent who answers them, and its erasure. */
describe('what the customers read', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let readings: InMemoryArticleReadingStore;
  let events: InMemoryEventRecorder;
  let clock: FakeClock;
  let record: RecordArticleReading;
  let link: LinkReadingsToTicket;
  let list: ListTicketReadings;
  let kept: ListReaderData;
  let erase: EraseReader;
  /** Who each product got to know by what they read. */
  let known: string[];
  let readers: ConstructorParameters<typeof RecordArticleReading>[0]['readers'];
  const ids = new FakeIdGenerator();
  const contexts = () => new DefaultDomainContextFactory(clock, ids);
  const ctx = () => contexts().create({ actor: desk('PRODUCT_ADMIN') });

  const published = async (title = 'Cambiar la clave', productId = PRODUCT): Promise<Article> => {
    const article = expectOk(Article.create({ productId, content: { title, summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx()));
    expectOk(article.publish(ctx()));
    const version = article.published;
    if (version !== null) await versions.add({ ...version, articleId: article.id, productId });
    expectOk(await articles.save(article));
    return article;
  };
  const change = async (articleId: string, action: (article: Article) => void): Promise<void> => {
    const article = (await articles.findById(articleId)).unwrap();
    action(article);
    expectOk(await articles.save(article));
  };
  const turn = async (on: boolean, productId = PRODUCT): Promise<void> => {
    const current = await settings.of(productId);
    current.suggestArticles(on, ctx());
    expectOk(await settings.save(current));
  };
  const opened = (overrides: Partial<Parameters<LinkReadingsToTicket['execute']>[0]> = {}): Promise<void> => link.execute({ ticketId: TICKET, productId: PRODUCT, contactId: ANA, openedAt: clock.now(), ...overrides });
  const titles = async (actor: ActorRef): Promise<readonly string[]> => (await list.execute({ actor, ticketId: TICKET })).map((reading) => reading.title);

  beforeEach(async () => {
    [articles, versions, settings, readings, events] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryKnowledgeSettingsRepository(), new InMemoryArticleReadingStore(), new InMemoryEventRecorder()];
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    const policy = new KnowledgeAccessPolicy();
    const products = { findMany: (wanted: readonly string[]) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((product) => wanted.includes(product)).map((product) => ({ id: product, name: product, active: true }))) };
    const customers: ConstructorParameters<typeof RecordArticleReading>[0]['customers'] = {
      sourceOf: (actor, aliasId) => {
        if (actor.type !== 'CONTACT') return Promise.resolve(None);
        if ('productId' in actor) return Promise.resolve(aliasId === undefined ? Some({ productId: actor.productId }) : None);
        return Promise.resolve(aliasId === ALIAS ? Some({ productId: PRODUCT }) : None);
      },
    };
    known = [];
    readers = { markKnownIn: (contactId, productId) => Promise.resolve(void known.push(`${contactId} in ${productId}`)) };
    record = new RecordArticleReading({ articles, settings, customers, readers, readings, clock, ids });
    link = new LinkReadingsToTicket(readings);
    list = new ListTicketReadings({ readings, articles, versions });
    kept = new ListReaderData({ readings, policy });
    erase = new EraseReader({ readings, products, policy, events, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() });
    await turn(true);
  });

  describe('next to the ticket', () => {
    it('are told by title, with the answer, the last one first', async () => {
      const [keys, invite] = [await published(), await published('Invitar a alguien')];
      expectOk(await record.execute({ actor: customer(), articleId: keys.id.toUpperCase() }));
      clock.advance({ seconds: 30 });
      expectOk(await record.execute({ actor: customer(), articleId: keys.id, resolved: false }));
      clock.advance({ seconds: 30 });
      expectOk(await record.execute({ actor: customer(), articleId: invite.id }));
      clock.advance({ seconds: 60 });
      await opened();
      expect(await list.execute({ actor: desk('AGENT'), ticketId: TICKET })).toEqual([
        { articleId: invite.id, title: 'Invitar a alguien', readAt: new Date('2026-12-24T12:01:00.000Z'), resolved: null, published: true },
        { articleId: keys.id, title: 'Cambiar la clave', readAt: new Date('2026-12-24T12:00:30.000Z'), resolved: false, published: true },
      ]);
    });

    it('are those of the day before it, by whoever opened it', async () => {
      const [old, foreign, recent] = [await published('Viejo'), await published('De otra persona'), await published('Reciente')];
      expectOk(await record.execute({ actor: customer(), articleId: old.id }));
      clock.advance({ minutes: 24 * 60, seconds: 1 });
      expectOk(await record.execute({ actor: customer(BETO), articleId: foreign.id }));
      expectOk(await record.execute({ actor: customer(), articleId: recent.id }));
      await opened();
      expect(await titles(desk('AGENT'))).toEqual(['Reciente']);
    });

    it('count for a ticket that entered through a group, by the product of its alias', async () => {
      const article = await published();
      expectOk(await record.execute({ actor: ofGroup, articleId: article.id, aliasId: ALIAS }));
      expectErr(await record.execute({ actor: ofGroup, articleId: article.id }), ArticleNotFoundError);
      await opened();
      expect(await titles(desk('AGENT'))).toEqual(['Cambiar la clave']);
    });

    it.each<[string, ActorRef, boolean]>([
      ['a reader of the product', desk('VIEWER'), true],
      ['an agent of the product', desk('AGENT'), true],
      ['its administrator', desk('PRODUCT_ADMIN'), true],
      ['an editor of Dojo without a role in Desk', dojo('EDITOR'), false], // never sees a ticket (ADR-0170 §9)
      ['an agent of another product', desk('PRODUCT_ADMIN', OTHER_PRODUCT), false],
      ['the customer', customer(), false],
    ])('are shown to %s: %#', async (_name, actor, shown) => {
      const article = await published();
      expectOk(await record.execute({ actor: customer(), articleId: article.id }));
      await opened();
      expect(await titles(actor)).toEqual(shown ? ['Cambiar la clave'] : []);
    });

    it('are named by what was published, never by a draft, and say whether it still is', async () => {
      const [edited, archived] = [await published('Publicado'), await published('Archivado')];
      for (const { id: articleId } of [edited, archived]) expectOk(await record.execute({ actor: customer(), articleId }));
      await opened();
      for (const { id: articleId } of [edited, archived]) await change(articleId, (article) => expectOk(article.saveDraft({ title: 'Borrador', summary: '', text: '', topicIds: [], language: 'es' }, ctx())));
      await change(archived.id, (article) => expectOk(article.archive(ctx())));
      const told = (await list.execute({ actor: desk('AGENT'), ticketId: TICKET })).map(({ title, published: still }) => [title, still]);
      expect(told.sort()).toEqual([
        ['Archivado', false],
        ['Publicado', true],
      ]);
    });
  });

  it('are kept only of what the customer could read', async () => {
    const [article, foreign] = [await published(), await published('De otro producto', OTHER_PRODUCT)];
    const draft = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Borrador', summary: '', text: '', topicIds: [], language: 'es' } }, ctx()));
    expectOk(await articles.save(draft));
    for (const articleId of [foreign.id, draft.id, GHOST, 'nada']) expectErr(await record.execute({ actor: customer(), articleId }), ArticleNotFoundError);
    expectErr(await record.execute({ actor: desk('PRODUCT_ADMIN'), articleId: article.id }), ArticleNotFoundError);
    await turn(false);
    expectErr(await record.execute({ actor: customer(), articleId: article.id }), ArticleNotFoundError);
    expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA })).toEqual([]);
    expect(known).toEqual([]);
  });

  it('make the product of the article know who read it, whatever they entered through', async () => {
    const article = await published();
    expectOk(await record.execute({ actor: ofGroup, articleId: article.id, aliasId: ALIAS }));
    expectOk(await record.execute({ actor: customer(BETO), articleId: article.id }));
    expect(known).toEqual([`${ANA} in ${PRODUCT}`, `${BETO} in ${PRODUCT}`]);
  });

  it('are not kept of somebody the product could not get to know: nobody would find them to erase it', async () => {
    const article = await published();
    readers.markKnownIn = () => Promise.reject(new Error('The contacts are down'));
    await expect(record.execute({ actor: ofGroup, articleId: article.id, aliasId: ALIAS })).rejects.toThrow('The contacts are down');
    expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA })).toEqual([]);
  });

  describe('kept of a person', () => {
    beforeEach(async () => {
      await turn(true, OTHER_PRODUCT);
      for (const title of ['Uno', 'Dos']) expectOk(await record.execute({ actor: customer(), articleId: (await published(title)).id }));
      expectOk(await record.execute({ actor: customer(ANA, OTHER_PRODUCT), articleId: (await published('Tres', OTHER_PRODUCT)).id }));
      expectOk(await record.execute({ actor: customer(BETO), articleId: (await published('Cuatro')).id }));
      await opened();
    });

    it('is counted for the administrator of each product, and for nobody else', async () => {
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA.toUpperCase() })).toEqual([{ productId: PRODUCT, readings: 2 }]);
      const both: ActorRef = { ...desk('PRODUCT_ADMIN'), memberships: [PRODUCT, OTHER_PRODUCT].map((productId) => ({ productId, role: 'PRODUCT_ADMIN' as const })) } as ActorRef;
      expect(await kept.execute({ actor: both, contactId: ANA })).toEqual([{ productId: PRODUCT, readings: 2 }, { productId: OTHER_PRODUCT, readings: 1 }]);
      for (const actor of [desk('SUPERVISOR'), dojo('EDITOR'), customer()]) expect(await kept.execute({ actor, contactId: ANA })).toEqual([]);
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: 'nada' })).toEqual([]);
    });

    it('is erased whole, in that product, and the trail says who asked and of whom', async () => {
      expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT.toUpperCase(), contactId: ANA.toUpperCase() }));
      expect(await titles(desk('AGENT'))).toEqual([]);
      expect((await readings.countByProduct(ANA, [PRODUCT, OTHER_PRODUCT])).get(OTHER_PRODUCT)).toBe(1);
      expect((await readings.countByProduct(BETO, [PRODUCT])).get(PRODUCT)).toBe(1);
      expect(events.events.map(({ type, payload, actor }) => ({ type, payload, actor }))).toEqual([{ type: READER_ERASED, payload: { productId: PRODUCT, contactId: ANA }, actor: { type: 'AGENT', id: EDITH } }]);

      expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT, contactId: ANA })); // nothing left: nothing to tell
      expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT, contactId: 'nada' }));
      expect(events.events).toHaveLength(1);
    });

    it.each<[string, ActorRef, string]>([['a supervisor', desk('SUPERVISOR'), PRODUCT], ['an editor', dojo('EDITOR'), PRODUCT], ['the administrator of another product', desk('PRODUCT_ADMIN', OTHER_PRODUCT), PRODUCT], ['a customer', customer(), PRODUCT], ['the administrator of no real product', desk('PRODUCT_ADMIN', GHOST), GHOST]])(
      'is not erased by %s',
      async (_name, actor, productId) => {
        expectErr(await erase.execute({ actor, productId, contactId: ANA }), ArticleNotAllowedError);
        expect((await readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(2);
        expect(events.events).toEqual([]);
      },
    );
  });
});
