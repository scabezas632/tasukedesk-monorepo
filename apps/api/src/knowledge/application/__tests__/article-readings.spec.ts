import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleReadingStore } from '../../../../test/fakes/in-memory-article-reading.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamAttemptStore } from '../../../../test/fakes/in-memory-exam-attempt.store.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { Certificate } from '../../domain/certificate.js';
import { EraseReader, LinkReadingsToTicket, ListContactReadings, ListReaderData, ListTicketReadings, READER_ERASED, RecordArticleReading } from '../article-readings.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GHOST, GROUP, EDITH, ANA, BETO, TICKET] = [id('aa'), id('ab'), id('af'), id('b1'), id('e0'), id('e1'), id('e2'), id('d1')];

const customer = (contactId = ANA, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const desk = (role: ProductRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const dojo = (role: KnowledgeRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: true, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });

/** ADR-0170 §4, §10: what a customer read, for the agent who answers them, and its erasure. */
describe('what the customers read', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let readings: InMemoryArticleReadingStore;
  let progress: InMemoryLearningProgressStore;
  let attempts: InMemoryExamAttemptStore;
  let certificates: InMemoryCertificateRepository;
  let events: InMemoryEventRecorder;
  let clock: FakeClock;
  let record: RecordArticleReading;
  let link: LinkReadingsToTicket;
  let list: ListTicketReadings;
  let ofContact: ListContactReadings;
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
  /** The customer opened the article, before a ticket unless it says otherwise. */
  const recorded = async (command: { readonly articleId: string; readonly actor?: ActorRef; readonly place?: 'REQUEST' | 'ACADEMY'; readonly resolved?: boolean; readonly language?: 'es' | 'en' }): Promise<void> =>
    expectOk(await record.execute({ actor: customer(), place: 'REQUEST', ...command }));
  const opened = (overrides: Partial<Parameters<LinkReadingsToTicket['execute']>[0]> = {}): Promise<void> => link.execute({ ticketId: TICKET, productId: PRODUCT, contactId: ANA, openedAt: clock.now(), ...overrides });
  const titles = async (actor: ActorRef): Promise<readonly string[]> => (await list.execute({ actor, ticketId: TICKET })).map((reading) => reading.title);

  beforeEach(() => {
    [articles, versions, readings, progress, events] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryArticleReadingStore(), new InMemoryLearningProgressStore(), new InMemoryEventRecorder()];
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    [attempts, certificates] = [new InMemoryExamAttemptStore(), new InMemoryCertificateRepository()];
    const policy = new KnowledgeAccessPolicy();
    const products = { findMany: (wanted: readonly string[]) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((product) => wanted.includes(product)).map((product) => ({ id: product, name: product, active: true }))) };
    known = [];
    readers = { markKnownIn: (contactId, productId) => Promise.resolve(void known.push(`${contactId} in ${productId}`)) };
    record = new RecordArticleReading({ articles, customers: new FakeKnowledgeCustomers({ productIds: [PRODUCT], aliases: [] }), readers, readings, clock, ids });
    link = new LinkReadingsToTicket(readings);
    list = new ListTicketReadings({ readings, articles, versions });
    ofContact = new ListContactReadings({ readings, progress, articles, versions });
    kept = new ListReaderData({ readings, progress, attempts, certificates, policy });
    erase = new EraseReader({ readings, progress, attempts, certificates, products, policy, events, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() });
  });

  describe('next to the ticket', () => {
    it('are told by title, with the answer, the last one first', async () => {
      const [keys, invite] = [await published(), await published('Invitar a alguien')];
      await recorded({ articleId: keys.id.toUpperCase() });
      clock.advance({ seconds: 30 });
      await recorded({ articleId: keys.id, resolved: false });
      clock.advance({ seconds: 30 });
      await recorded({ articleId: invite.id, place: 'ACADEMY' });
      clock.advance({ seconds: 60 });
      await opened();
      expect(await list.execute({ actor: desk('AGENT'), ticketId: TICKET })).toEqual([
        { articleId: invite.id, title: 'Invitar a alguien', place: 'ACADEMY', readAt: new Date('2026-12-24T12:01:00.000Z'), resolved: null, published: true },
        { articleId: keys.id, title: 'Cambiar la clave', place: 'REQUEST', readAt: new Date('2026-12-24T12:00:30.000Z'), resolved: false, published: true },
      ]);
    });

    it('keep the language it was shown to them in, and are told of by the title of the original, archived too (ADR-0172 §7)', async () => {
      const article = await published('Cambiar la clave');
      await recorded({ articleId: article.id, language: 'en' });
      const languages = async () => (await readings.latestOf(ANA, PRODUCT, 5)).map(({ language }) => language);
      expect(await languages()).toEqual(['es']); // it was not in English yet
      await change(article.id, (one) => {
        expectOk(one.saveTranslation('en', { title: 'Change the password', summary: 's', text: 't' }, ctx()));
        expectOk(one.publishTranslation('en', { original: 1 }, ctx()));
      });
      const translated = (await articles.findById(article.id)).unwrap().publishedIn('en');
      if (translated !== null) await versions.add({ ...translated, articleId: article.id, productId: PRODUCT });
      clock.advance({ seconds: 30 });
      await recorded({ articleId: article.id, language: 'en' });
      expect(await languages()).toEqual(['en']);
      await opened();
      expect(await titles(desk('AGENT'))).toEqual(['Cambiar la clave']);
      await change(article.id, (one) => expectOk(one.archive(ctx())));
      expect(await titles(desk('AGENT'))).toEqual(['Cambiar la clave']);
    });

    it('are told of by the last title it had, once an archived article changes its language (ADR-0172 §1)', async () => {
      const article = await published('Cambiar la clave');
      await recorded({ articleId: article.id });
      await opened();
      await change(article.id, (one) => expectOk(one.archive(ctx())));
      await change(article.id, (one) => expectOk(one.restore(ctx())));
      await change(article.id, (one) => expectOk(one.saveDraft({ title: 'Change the password', summary: 's', text: 't', topicIds: [], language: 'en' }, ctx())));
      expect(await titles(desk('AGENT'))).toEqual(['Cambiar la clave']);
    });

    it('are those of the day before it, by whoever opened it', async () => {
      const [old, foreign, recent] = [await published('Viejo'), await published('De otra persona'), await published('Reciente')];
      await recorded({ articleId: old.id });
      clock.advance({ minutes: 24 * 60, seconds: 1 });
      await recorded({ actor: customer(BETO), articleId: foreign.id });
      await recorded({ articleId: recent.id });
      await opened();
      expect(await titles(desk('AGENT'))).toEqual(['Reciente']);
    });

    it('count for a ticket that entered through a group, by the product of the article', async () => {
      await recorded({ actor: ofGroup, articleId: (await published()).id });
      await opened();
      expect(await titles(desk('AGENT'))).toEqual(['Cambiar la clave']);
    });

    it('are told once for an article read in both places, as it was read last', async () => {
      const { id: articleId } = await published();
      await recorded({ articleId, place: 'ACADEMY', resolved: true });
      clock.advance({ seconds: 30 });
      await recorded({ articleId });
      await opened();
      expect((await list.execute({ actor: desk('AGENT'), ticketId: TICKET })).map(({ place, resolved }) => [place, resolved])).toEqual([['REQUEST', null]]);
    });

    it.each<[string, ActorRef, boolean]>([
      ['a reader of the product', desk('VIEWER'), true],
      ['an agent of the product', desk('AGENT'), true],
      ['its administrator', desk('PRODUCT_ADMIN'), true],
      ['an editor of Dojo without a role in Desk', dojo('EDITOR'), false], // never sees a ticket (ADR-0170 §9)
      ['an agent of another product', desk('PRODUCT_ADMIN', OTHER_PRODUCT), false],
      ['the customer', customer(), false],
    ])('are shown to %s: %#', async (_name, actor, shown) => {
      await recorded({ articleId: (await published()).id });
      await opened();
      expect(await titles(actor)).toEqual(shown ? ['Cambiar la clave'] : []);
    });

    it('are named by what was published, never by a draft, and say whether it still is', async () => {
      const [edited, archived] = [await published('Publicado'), await published('Archivado')];
      for (const { id: articleId } of [edited, archived]) await recorded({ articleId });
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

  describe('on the page of the contact', () => {
    const complete = (articleId: string, contactId = ANA, productId = PRODUCT): Promise<void> => progress.complete({ id: ids.next(), contactId, productId, articleId, number: 1, at: clock.now() });
    const read = (actor: ActorRef, contactId = ANA) => ofContact.execute({ actor, contactId });
    const both = (): ActorRef => ({ ...desk('AGENT'), memberships: [PRODUCT, OTHER_PRODUCT].map((productId) => ({ productId, role: 'AGENT' as const })) }) as ActorRef;

    it.each<[string, ActorRef, boolean]>([
      ['a reader of the product', desk('VIEWER'), true],
      ['an agent of the product', desk('AGENT'), true],
      ['a supervisor of the product', desk('SUPERVISOR'), true],
      ['its administrator', desk('PRODUCT_ADMIN'), true],
      ['the administrator of the organization without a role, with one in Dojo', dojo('EDITOR'), false],
      ['an agent of another product', desk('PRODUCT_ADMIN', OTHER_PRODUCT), false],
      ['the customer', customer(), false],
    ])('are shown to %s: %#', async (_name, actor, shown) => {
      await recorded({ articleId: (await published()).id });
      expect((await read(actor)).map(({ title }) => title)).toEqual(shown ? ['Cambiar la clave'] : []);
    });

    it('asks the store only about the products where the agent has a role in Desk', async () => {
      const asked: string[] = [];
      const spied = new ListContactReadings({ readings: { latestOf: (contactId, productId, limit) => { asked.push(productId); return readings.latestOf(contactId, productId, limit); } }, progress, articles, versions });
      for (const actor of [dojo('EDITOR'), customer()]) await spied.execute({ actor, contactId: ANA });
      await spied.execute({ actor: desk('VIEWER'), contactId: ANA });
      expect(asked).toEqual([PRODUCT]);
    });

    it('tells each with its product, title, place, moment, answer, whether it is published and whether they completed it, the newest first', async () => {
      const [keys, other] = [await published(), await published('De otro producto', OTHER_PRODUCT)];
      await recorded({ articleId: keys.id, resolved: false });
      clock.advance({ seconds: 30 });
      await recorded({ actor: customer(ANA, OTHER_PRODUCT), articleId: other.id, place: 'ACADEMY', resolved: true });
      await complete(keys.id);
      await complete(other.id, BETO, OTHER_PRODUCT); // somebody else's completion is not theirs
      expect(await read(both(), ANA.toUpperCase())).toEqual([
        { productId: OTHER_PRODUCT, articleId: other.id, title: 'De otro producto', place: 'ACADEMY', readAt: new Date('2026-12-24T12:00:30.000Z'), resolved: true, published: true, completed: false },
        { productId: PRODUCT, articleId: keys.id, title: 'Cambiar la clave', place: 'REQUEST', readAt: new Date('2026-12-24T12:00:00.000Z'), resolved: false, published: true, completed: true },
      ]);
    });

    it('are ten at most in each product', async () => {
      for (let n = 0; n < 12; n++) {
        await recorded({ articleId: (await published(`Número ${n}`)).id });
        clock.advance({ seconds: 1 });
      }
      await recorded({ actor: customer(ANA, OTHER_PRODUCT), articleId: (await published('Otro', OTHER_PRODUCT)).id });
      const told = await read(both());
      expect([told.filter((item) => item.productId === PRODUCT).length, told.filter((item) => item.productId === OTHER_PRODUCT).length]).toEqual([10, 1]);
      expect(told.map(({ title }) => title)).not.toContain('Número 1');
    });

    it('are named as next to a ticket, and leave out an article that no longer exists', async () => {
      const archived = await published('Archivado');
      await recorded({ articleId: archived.id });
      await readings.record({ id: ids.next(), productId: PRODUCT, contactId: ANA, articleId: GHOST, place: 'ACADEMY', at: clock.now(), since: clock.now() });
      await change(archived.id, (article) => expectOk(article.archive(ctx())));
      expect((await read(desk('AGENT'))).map(({ title, published: still }) => [title, still])).toEqual([['Archivado', false]]);
    });

    it('answers nothing for a person who read nothing, and for an id that is not one', async () => {
      await recorded({ articleId: (await published()).id });
      expect([await read(desk('AGENT'), BETO), await read(desk('AGENT'), 'nada')]).toEqual([[], []]);
    });
  });

  it('are kept only of what the customer could read', async () => {
    const [article, foreign] = [await published(), await published('De otro producto', OTHER_PRODUCT)];
    const draft = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Borrador', summary: '', text: '', topicIds: [], language: 'es' } }, ctx()));
    expectOk(await articles.save(draft));
    for (const place of ['REQUEST', 'ACADEMY'] as const) {
      for (const articleId of [foreign.id, draft.id, GHOST, 'nada']) expectErr(await record.execute({ actor: customer(), articleId, place }), ArticleNotFoundError);
      expectErr(await record.execute({ actor: ofGroup, articleId: foreign.id, place }), ArticleNotFoundError);
      expectErr(await record.execute({ actor: desk('PRODUCT_ADMIN'), articleId: article.id, place }), ArticleNotFoundError);
    }
    expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA })).toEqual([]);
    expect(known).toEqual([]);
  });

  it('make the product of the article know who read it, whatever they entered through', async () => {
    const article = await published();
    await recorded({ actor: ofGroup, articleId: article.id, place: 'ACADEMY' });
    await recorded({ actor: customer(BETO), articleId: article.id });
    expect(known).toEqual([`${ANA} in ${PRODUCT}`, `${BETO} in ${PRODUCT}`]);
  });

  it('are not kept of somebody the product could not get to know: nobody would find them to erase it', async () => {
    const article = await published();
    readers.markKnownIn = () => Promise.reject(new Error('The contacts are down'));
    await expect(record.execute({ actor: ofGroup, articleId: article.id, place: 'ACADEMY' })).rejects.toThrow('The contacts are down');
    expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA })).toEqual([]);
  });

  describe('kept of a person', () => {
    const completes = (articleId: string, contactId = ANA, productId = PRODUCT): Promise<void> => progress.complete({ id: ids.next(), contactId, productId, articleId, number: 1, at: clock.now() });
    const none = { completed: 0, passed: 0, attempts: 0, certificates: 0 };

    beforeEach(async () => {
      await recorded({ articleId: (await published('Uno')).id });
      await recorded({ articleId: (await published('Dos')).id, place: 'ACADEMY' });
      await recorded({ actor: customer(ANA, OTHER_PRODUCT), articleId: (await published('Tres', OTHER_PRODUCT)).id });
      await recorded({ actor: customer(BETO), articleId: (await published('Cuatro')).id });
      await opened();
    });

    it('is counted for the administrator of each product, and for nobody else', async () => {
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA.toUpperCase() })).toEqual([{ productId: PRODUCT, readings: 2, ...none }]);
      const both: ActorRef = { ...desk('PRODUCT_ADMIN'), memberships: [PRODUCT, OTHER_PRODUCT].map((productId) => ({ productId, role: 'PRODUCT_ADMIN' as const })) } as ActorRef;
      expect(await kept.execute({ actor: both, contactId: ANA })).toEqual([{ productId: PRODUCT, readings: 2, ...none }, { productId: OTHER_PRODUCT, readings: 1, ...none }]);
      for (const actor of [desk('SUPERVISOR'), dojo('EDITOR'), customer()]) expect(await kept.execute({ actor, contactId: ANA })).toEqual([]);
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: 'nada' })).toEqual([]);
    });

    it('tells the articles they completed too, which stay after the readings are forgotten (ADR-0170 §10)', async () => {
      const carla = id('e3');
      for (const articleId of [id('c1'), id('c2')]) await completes(articleId, carla);
      await completes(id('c1'));
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: carla })).toEqual([{ productId: PRODUCT, readings: 0, ...none, completed: 2 }]);
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: ANA })).toEqual([{ productId: PRODUCT, readings: 2, ...none, completed: 1 }]);
    });

    it('tells the exams they passed and the attempts that are kept, each alone enough to be found and erased', async () => {
      const [dora, elio, path] = [id('e4'), id('e5'), id('d5')];
      await progress.pass({ id: ids.next(), contactId: dora, productId: PRODUCT, examId: path, number: 1, at: clock.now() }); // its attempt was forgotten after its term
      for (const attempt of [1, 2]) await attempts.record({ id: ids.next(), contactId: elio, productId: PRODUCT, examId: path, attempt, number: 1, answeredAt: clock.now(), right: 0, total: 1, needed: 1, passed: false, missed: [id('f1')] });
      const seen = async () => Promise.all([dora, elio].map((contactId) => kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId })));
      expect(await seen()).toEqual([[{ productId: PRODUCT, readings: 0, ...none, passed: 1 }], [{ productId: PRODUCT, readings: 0, ...none, attempts: 2 }]]);
      for (const contactId of [dora, elio]) expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT, contactId }));
      expect([await seen(), events.events.map(({ payload }) => payload)]).toEqual([[[], []], [dora, elio].map((contactId) => ({ productId: PRODUCT, contactId }))]);
    });

    it('tells the certificates they were issued, annulled ones too, and erases them (ADR-0170 §7, §10)', async () => {
      const [flor, facts] = [id('e6'), { kind: 'ARTICLE' as const, name: 'Flor Díaz', title: 'Uno', academyName: 'Academia', signature: null, examNumber: 1, earnedAt: clock.now(), earnedOn: '2027-01-03' }];
      for (const [subjectId, productId] of [[id('c1'), PRODUCT], [id('c2'), PRODUCT], [id('c3'), OTHER_PRODUCT]] as const) {
        const certificate = expectOk(Certificate.issue({ ...facts, productId, contactId: flor, subjectId }, ctx()));
        if (subjectId === id('c2')) expectOk(certificate.annul('Se emitió por error.', ctx()));
        expectOk(await certificates.save(certificate));
      }
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: flor })).toEqual([{ productId: PRODUCT, readings: 0, ...none, certificates: 2 }]);
      expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT, contactId: flor }));
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: flor })).toEqual([]);
      expect([await certificates.countByProduct(flor, [PRODUCT, OTHER_PRODUCT]), events.events.map(({ payload }) => payload)]).toEqual([new Map([[OTHER_PRODUCT, 1]]), [{ productId: PRODUCT, contactId: flor }]]);
    });

    it('is erased with what they completed, and told in the trail also when that is all there was', async () => {
      const carla = id('e3');
      for (const [contactId, productId] of [[carla, PRODUCT], [ANA, PRODUCT], [ANA, OTHER_PRODUCT]] as const) await completes(id('c1'), contactId, productId);
      for (const contactId of [carla, ANA]) expectOk(await erase.execute({ actor: desk('PRODUCT_ADMIN'), productId: PRODUCT, contactId }));
      expect(events.events.map(({ type, payload }) => [type, payload])).toEqual([carla, ANA].map((contactId) => [READER_ERASED, { productId: PRODUCT, contactId }]));
      expect(await kept.execute({ actor: desk('PRODUCT_ADMIN'), contactId: carla })).toEqual([]);
      expect((await progress.of(ANA, [PRODUCT, OTHER_PRODUCT])).articles.size).toBe(1); // that of the other product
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
