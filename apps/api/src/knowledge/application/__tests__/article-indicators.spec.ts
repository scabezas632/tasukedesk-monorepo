import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleReadingStore } from '../../../../test/fakes/in-memory-article-reading.store.js';
import { InMemoryArticleShowingStore } from '../../../../test/fakes/in-memory-article-showing.store.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleNotAllowedError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { CountShownArticles, GetArticleIndicators } from '../article-indicators.js';
import type { ArticleIndicators } from '../article-indicators.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GROUP, ALIAS, EDITH, ANA, BETO, TICKET, ACCESS, BILLING] = [id('aa'), id('ab'), id('b1'), id('b2'), id('e0'), id('e1'), id('e2'), id('d1'), id('c1'), id('c2')];
const NOTHING_THERE = { opened: 0, resolved: 0, unresolved: 0 };
const DAY = { from: new Date('2026-12-24T00:00:00.000Z'), to: new Date('2026-12-25T00:00:00.000Z') };

const customer = (productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const desk = (role: ProductRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const dojo = (role: KnowledgeRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: true, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });

/** ADR-0170 §4: how the articles offered before a ticket do. */
describe('the indicators of the articles', () => {
  let articles: InMemoryArticleRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let readings: InMemoryArticleReadingStore;
  let showings: InMemoryArticleShowingStore;
  let clock: FakeClock;
  let show: CountShownArticles;
  let indicators: GetArticleIndicators;
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: desk('PRODUCT_ADMIN') });

  const content = (title: string, topicIds: readonly string[] = []) => ({ title, summary: 's', text: 't', topicIds, language: 'es' as const });
  const written = async (title: string, publish: boolean, productId = PRODUCT, topicIds: readonly string[] = []): Promise<Article> => {
    const article = expectOk(Article.create({ productId, content: content(title, topicIds) }, ctx()));
    if (publish) expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article;
  };
  const archive = async (articleId: string): Promise<void> => {
    const article = (await articles.findById(articleId)).unwrap();
    expectOk(article.archive(ctx()));
    expectOk(await articles.save(article));
  };
  const turn = async (on: boolean): Promise<void> => {
    const current = await settings.of(PRODUCT);
    expectOk(current.change({ suggestsArticles: on }, ctx()));
    expectOk(await settings.save(current));
  };
  const read = (articleId: string, contactId: string, resolved?: boolean, place: 'REQUEST' | 'ACADEMY' = 'REQUEST'): Promise<void> =>
    readings.record({ id: ids.next(), productId: PRODUCT, contactId, articleId, place, at: clock.now(), since: DAY.from, resolved });
  const today = async (actor: ActorRef = dojo('EDITOR')): Promise<ArticleIndicators> => expectOk(await indicators.execute({ actor, productId: PRODUCT, ...DAY }));
  const shownOf = async (): Promise<Record<string, number>> => Object.fromEntries((await today()).items.map(({ title, shown }) => [title, shown]));

  beforeEach(async () => {
    [articles, settings, readings, showings] = [new InMemoryArticleRepository(), new InMemoryKnowledgeSettingsRepository(), new InMemoryArticleReadingStore(), new InMemoryArticleShowingStore()];
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    const customers = new FakeKnowledgeCustomers({ productIds: [PRODUCT], aliases: [{ id: ALIAS, label: 'Entrar', productId: PRODUCT, topicId: ACCESS }] });
    show = new CountShownArticles({ articles, settings, customers, showings, clock, ids });
    indicators = new GetArticleIndicators({ articles, settings, readings, showings, policy: new KnowledgeAccessPolicy(), clock });
    await turn(true);
  });

  it('adds up, by article, what was shown, opened and answered, and the tickets that came after', async () => {
    const [keys, invite] = [await written('Cambiar la clave', true, PRODUCT, [ACCESS]), await written('Invitar a alguien', true)];
    await show.execute({ actor: customer(), articleIds: [keys.id, invite.id] });
    await show.execute({ actor: customer(), articleIds: [invite.id] });
    await show.execute({ actor: ofGroup, aliasId: ALIAS, articleIds: [invite.id] });
    await read(keys.id, ANA, false);
    await read(invite.id, ANA);
    await readings.linkTicket({ ticketId: TICKET, productId: PRODUCT, contactId: ANA, from: DAY.from, until: clock.now() });
    await read(invite.id, BETO, true);
    expect(await today()).toEqual({
      suggestsArticles: true,
      totals: { shown: 4, opened: 3, resolved: 1, unresolved: 1, tickets: 1, academy: NOTHING_THERE }, // one ticket, whatever was read before it
      items: [
        { articleId: invite.id, title: 'Invitar a alguien', published: true, topicIds: [], shown: 3, opened: 2, resolved: 1, unresolved: 0, tickets: 1, academy: NOTHING_THERE, reviewOn: '2027-06-24', improve: ['TICKETS'] },
        { articleId: keys.id, title: 'Cambiar la clave', published: true, topicIds: [ACCESS], shown: 1, opened: 1, resolved: 0, unresolved: 1, tickets: 1, academy: NOTHING_THERE, reviewOn: '2027-06-24', improve: ['ANSWERS', 'TICKETS'] },
      ],
    });
    const before = { from: new Date('2026-12-23T00:00:00.000Z'), to: DAY.from };
    expect(expectOk(await indicators.execute({ actor: dojo('EDITOR'), productId: PRODUCT, ...before })).totals).toEqual({ shown: 0, opened: 0, resolved: 0, unresolved: 0, tickets: 0, academy: NOTHING_THERE });
  });

  it('tells apart what was read in the academy, with the answers to «¿Te sirvió?» (§3)', async () => {
    const [keys, old] = [await written('Cambiar la clave', true), await written('Archivado, leído en la academia', true)];
    await read(keys.id, ANA);
    await read(keys.id, ANA, true, 'ACADEMY');
    await read(keys.id, BETO, false, 'ACADEMY');
    await read(old.id, BETO, undefined, 'ACADEMY');
    await archive(old.id);
    await readings.linkTicket({ ticketId: TICKET, productId: PRODUCT, contactId: BETO, from: DAY.from, until: clock.now() });
    const { totals, items } = await today();
    expect(totals).toEqual({ shown: 0, opened: 1, resolved: 0, unresolved: 0, tickets: 0, academy: { opened: 3, resolved: 1, unresolved: 1 } });
    expect(items.map(({ title, opened, academy }) => [title, opened, academy])).toEqual([
      ['Cambiar la clave', 1, { opened: 2, resolved: 1, unresolved: 1 }],
      ['Archivado, leído en la academia', 0, { opened: 1, resolved: 0, unresolved: 0 }],
    ]);
  });

  it('names every article the customers read, also one nobody was shown, and of the rest only what had readers', async () => {
    await written('Nunca mostrado', true);
    await written('En borrador', false);
    const [old, unseen] = [await written('Archivado con lecturas', true), await written('Archivado sin lecturas', true)];
    await read(old.id, ANA);
    await archive(old.id);
    await archive(unseen.id);
    await written('De otro producto', true, OTHER_PRODUCT);
    expect((await today()).items.map(({ title, published, opened }) => [title, published, opened])).toEqual([
      ['Archivado con lecturas', false, 1],
      ['Nunca mostrado', true, 0],
    ]);
  });

  it('names the topics the customers find each article by: those published, never the ones of a draft', async () => {
    const [keys, old] = [await written('Cambiar la clave', true, PRODUCT, [ACCESS]), await written('Archivado con lecturas', true, PRODUCT, [BILLING])];
    const changed = (await articles.findById(keys.id)).unwrap();
    expectOk(changed.saveDraft(content('Otro título', [BILLING]), ctx()));
    expectOk(await articles.save(changed));
    await read(old.id, ANA);
    await archive(old.id);
    expect((await today()).items.map(({ title, topicIds }) => [title, topicIds])).toEqual([
      ['Archivado con lecturas', []],
      ['Cambiar la clave', [ACCESS]],
    ]);
  });

  it('says when each is to be reviewed, and judges it today, whatever the period asked for', async () => {
    const [keys, old] = [await written('Cambiar la clave', true), await written('Archivado con lecturas', true)];
    await read(old.id, ANA);
    await archive(old.id);
    const lastYear = { from: new Date('2025-12-01T00:00:00.000Z'), to: new Date('2025-12-02T00:00:00.000Z') };
    const asked = async () => expectOk(await indicators.execute({ actor: dojo('EDITOR'), productId: PRODUCT, ...lastYear })).items;
    expect((await asked()).map(({ articleId, reviewOn, improve }) => [articleId, reviewOn, improve])).toEqual([[keys.id, '2027-06-24', []]]);
    clock.advance({ minutes: 168 * 24 * 60 }); // June 10th: 14 days before the day of the review
    expect((await asked()).map(({ improve }) => improve)).toEqual([['REVIEW_DUE']]);
    expect((await today()).items.map(({ reviewOn, improve }) => [reviewOn, improve])).toEqual([
      [null, []], // the archived one was opened in the period, so it goes first
      ['2027-06-24', ['REVIEW_DUE']],
    ]);
    clock.advance({ minutes: 15 * 24 * 60 }); // June 25th: the day after it
    expect((await asked()).map(({ improve }) => improve)).toEqual([['REVIEW_OVERDUE']]);
  });

  it('is for who publishes in the product: an editor, or its administrator', async () => {
    for (const actor of [desk('PRODUCT_ADMIN'), dojo('EDITOR')]) expect((await today(actor)).items).toEqual([]);
    for (const actor of [dojo('AUTHOR'), desk('SUPERVISOR'), desk('PRODUCT_ADMIN', OTHER_PRODUCT), customer()]) {
      expectErr(await indicators.execute({ actor, productId: PRODUCT, ...DAY }), ArticleNotAllowedError);
    }
    expect(expectOk(await indicators.execute({ actor: dojo('EDITOR'), productId: PRODUCT.toUpperCase(), ...DAY })).suggestsArticles).toBe(true);
  });

  it('counts an article once each time it says it was shown, and nothing the customer could not be shown', async () => {
    const [keys, draft, foreign] = [await written('Cambiar la clave', true), await written('En borrador', false), await written('De otro producto', true, OTHER_PRODUCT)];
    await show.execute({ actor: customer(), articleIds: [keys.id, keys.id.toUpperCase(), draft.id, foreign.id, 'nada'] });
    expect(await shownOf()).toEqual({ 'Cambiar la clave': 1 });
    await show.execute({ actor: ofGroup, articleIds: [keys.id] }); // no alias chosen
    await show.execute({ actor: dojo('EDITOR'), articleIds: [keys.id] });
    await turn(false);
    await show.execute({ actor: customer(), articleIds: [keys.id] });
    expect(await shownOf()).toEqual({ 'Cambiar la clave': 1 });
    expect((await today()).suggestsArticles).toBe(false);
  });
});
