import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleReadingStore } from '../../../application/ports/article-reading.store.js';

export interface ArticleReadingWorld {
  readonly readings: ArticleReadingStore;
  reset(): Promise<void>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, BETO, KEYS, INVITE, TICKET, NEXT_TICKET] = [id('aa'), id('ab'), id('e1'), id('e2'), id('a1'), id('a2'), id('d1'), id('d2')];
const at = (time: string): Date => new Date(`2026-12-24T${time}:00.000Z`);
const DAY = 24 * 60 * 60 * 1000;

/** The suite the in-memory and the Mongo store of what the customers read must pass (ADR-0170 §4, §10). */
export function articleReadingStoreContract(make: () => Promise<ArticleReadingWorld>): void {
  let world: ArticleReadingWorld;
  let next = 0;
  const read = (articleId: string, time: string, overrides: { contactId?: string; productId?: string; place?: 'REQUEST' | 'ACADEMY'; resolved?: boolean; language?: 'es' | 'en' } = {}): Promise<void> =>
    world.readings.record({ id: id(`f${(next++ % 16).toString(16)}`), productId: PRODUCT, contactId: ANA, articleId, place: 'REQUEST', at: at(time), since: new Date(at(time).getTime() - DAY), ...overrides });
  const opened = (ticketId: string, time: string, contactId = ANA): Promise<void> => world.readings.linkTicket({ ticketId, productId: PRODUCT, contactId, from: new Date(at(time).getTime() - DAY), until: at(time) });

  beforeEach(async () => {
    next = 0;
    world = await make();
    await world.reset();
  });

  it('tells what was read before a ticket, the last one first, with the answer', async () => {
    await read(KEYS, '09:00');
    await read(KEYS, '09:01', { resolved: false });
    await read(INVITE, '09:05', { place: 'ACADEMY' });
    await opened(TICKET, '09:10');
    expect(await world.readings.ofTicket(TICKET.toUpperCase())).toEqual([
      { productId: PRODUCT, articleId: INVITE, place: 'ACADEMY', readAt: at('09:05'), resolved: null },
      { productId: PRODUCT, articleId: KEYS, place: 'REQUEST', readAt: at('09:01'), resolved: false },
    ]);
    expect(await world.readings.ofTicket(NEXT_TICKET)).toEqual([]);
    expect(await world.readings.ofTicket('nada')).toEqual([]);
  });

  it('is one reading while the customer goes back to the article, and keeps their answer', async () => {
    await read(KEYS, '09:00', { resolved: true });
    await read(KEYS, '09:30');
    expect((await world.readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(1);
    await opened(TICKET, '10:00');
    expect(await world.readings.ofTicket(TICKET)).toEqual([{ productId: PRODUCT, articleId: KEYS, place: 'REQUEST', readAt: at('09:30'), resolved: true }]);
  });

  it('is the same reading in another language: it keeps the last one, and their answer (ADR-0172 §3, §7)', async () => {
    await read(KEYS, '09:00', { language: 'es', resolved: true });
    await read(KEYS, '09:05', { language: 'en' });
    expect((await world.readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(1);
    await opened(TICKET, '09:10');
    expect(await world.readings.ofTicket(TICKET)).toEqual([{ productId: PRODUCT, articleId: KEYS, place: 'REQUEST', readAt: at('09:05'), resolved: true, language: 'en' }]);
    expect(await world.readings.latestOf(ANA, PRODUCT, 5)).toMatchObject([{ articleId: KEYS, language: 'en' }]);
  });

  it('is another reading in the academy, with an answer of its own', async () => {
    await read(KEYS, '09:00', { resolved: false });
    await read(KEYS, '09:05', { place: 'ACADEMY' });
    await read(KEYS, '09:06', { place: 'ACADEMY', resolved: true });
    expect((await world.readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(2);
    await opened(TICKET, '09:10');
    expect((await world.readings.ofTicket(TICKET)).map(({ place, resolved }) => [place, resolved])).toEqual([['ACADEMY', true], ['REQUEST', false]]);
  });

  it('is another reading once it led to a ticket, or a day later', async () => {
    await read(KEYS, '09:00');
    await opened(TICKET, '09:10');
    await read(KEYS, '09:20');
    expect((await world.readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(2);
    await world.readings.record({ id: id('b9'), productId: PRODUCT, contactId: ANA, articleId: KEYS, place: 'REQUEST', at: new Date(at('09:20').getTime() + DAY + 1), since: new Date(at('09:20').getTime() + 1) });
    expect((await world.readings.countByProduct(ANA, [PRODUCT])).get(PRODUCT)).toBe(3);
  });

  it('counts for every ticket of its window, and never for another customer, product or moment', async () => {
    await read(KEYS, '09:00');
    await read(INVITE, '09:00', { contactId: BETO });
    await read(INVITE, '09:00', { productId: OTHER_PRODUCT });
    await read(INVITE, '12:00');
    await opened(TICKET, '10:00');
    await opened(TICKET, '10:00'); // the event is delivered again
    await opened(NEXT_TICKET, '11:00');
    for (const ticketId of [TICKET, NEXT_TICKET]) expect((await world.readings.ofTicket(ticketId)).map((reading) => reading.articleId)).toEqual([KEYS]);
    await world.readings.linkTicket({ ticketId: id('d3'), productId: PRODUCT, contactId: ANA, from: at('09:01'), until: at('11:00') });
    expect(await world.readings.ofTicket(id('d3'))).toEqual([]);
  });

  it('erases what it keeps of one person in one product, and says how much', async () => {
    await read(KEYS, '09:00');
    await read(INVITE, '09:00');
    await opened(TICKET, '09:10');
    await read(KEYS, '09:00', { contactId: BETO });
    await read(KEYS, '09:00', { productId: OTHER_PRODUCT });
    expect(await inTenant(OTHER_TENANT_ID, () => world.readings.erase(ANA, PRODUCT))).toBe(0);
    expect(await world.readings.erase(ANA.toUpperCase(), PRODUCT)).toBe(2);
    expect(await world.readings.erase(ANA, PRODUCT)).toBe(0);
    expect(await world.readings.erase('nada', PRODUCT)).toBe(0);
    expect(await world.readings.ofTicket(TICKET)).toEqual([]);
    expect(await world.readings.countByProduct(ANA, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, 1]]));
    expect(await world.readings.countByProduct(BETO, [PRODUCT])).toEqual(new Map([[PRODUCT, 1]]));
    expect(await world.readings.countByProduct('nada', [PRODUCT])).toEqual(new Map());
    expect(await world.readings.countByProduct(ANA, [])).toEqual(new Map());
  });

  it('counts what a product read in a period, by article: what was opened, each answer and the tickets after it', async () => {
    await read(KEYS, '09:00', { resolved: false });
    await read(INVITE, '09:05');
    await opened(TICKET, '09:10');
    await read(KEYS, '10:00', { contactId: BETO, resolved: true });
    await read(INVITE, '10:00', { contactId: BETO });
    await opened(NEXT_TICKET, '10:10', BETO);
    await opened(id('d3'), '10:20', BETO);
    await read(KEYS, '11:00', { contactId: id('e3') });
    await read(KEYS, '10:30', { productId: OTHER_PRODUCT });
    const nothing = { opened: 0, resolved: 0, unresolved: 0 };
    const tallied = (from: string, to: string, productId = PRODUCT) => world.readings.tallyOf(productId, { from: at(from), to: at(to) });
    expect(await tallied('09:00', '11:00')).toEqual({
      tickets: 3,
      articles: new Map([
        [KEYS, { opened: 2, resolved: 1, unresolved: 1, tickets: 3, academy: nothing }],
        [INVITE, { opened: 2, resolved: 0, unresolved: 0, tickets: 3, academy: nothing }],
      ]),
    });
    expect(await tallied('11:00', '12:00')).toEqual({ tickets: 0, articles: new Map([[KEYS, { opened: 1, resolved: 0, unresolved: 0, tickets: 0, academy: nothing }]]) });
    expect(await tallied('12:00', '13:00')).toEqual({ tickets: 0, articles: new Map() });
    expect(await inTenant(OTHER_TENANT_ID, () => tallied('09:00', '12:00'))).toEqual({ tickets: 0, articles: new Map() });
  });

  it('counts apart what was read in the academy, whose readers opened no ticket because of it', async () => {
    await read(KEYS, '09:00');
    await read(KEYS, '09:01', { place: 'ACADEMY', resolved: true });
    await read(KEYS, '09:02', { place: 'ACADEMY', resolved: false, contactId: BETO });
    await read(INVITE, '09:03', { place: 'ACADEMY', contactId: BETO });
    await opened(TICKET, '09:10', BETO);
    expect(await world.readings.tallyOf(PRODUCT, { from: at('09:00'), to: at('10:00') })).toEqual({
      tickets: 0,
      articles: new Map([
        [KEYS, { opened: 1, resolved: 0, unresolved: 0, tickets: 0, academy: { opened: 2, resolved: 1, unresolved: 1 } }],
        [INVITE, { opened: 0, resolved: 0, unresolved: 0, tickets: 0, academy: { opened: 1, resolved: 0, unresolved: 0 } }],
      ]),
    });
  });

  it('tells the last articles one person opened in a product, each once as they opened it last, the newest first, up to a limit', async () => {
    await read(KEYS, '09:00', { place: 'ACADEMY', resolved: true });
    await read(INVITE, '09:05', { resolved: false });
    await read(KEYS, '09:10'); // the same article in the other place, opened later: that is the one told
    await read(INVITE, '09:20', { contactId: BETO });
    await read(INVITE, '09:30', { productId: OTHER_PRODUCT });
    await read(id('a3'), '08:00');
    const latest = (contactId = ANA, limit = 10) => world.readings.latestOf(contactId, PRODUCT, limit);
    expect(await latest(ANA.toUpperCase())).toEqual([
      { articleId: KEYS, place: 'REQUEST', readAt: at('09:10'), resolved: null },
      { articleId: INVITE, place: 'REQUEST', readAt: at('09:05'), resolved: false },
      { articleId: id('a3'), place: 'REQUEST', readAt: at('08:00'), resolved: null },
    ]);
    expect((await latest(ANA, 2)).map((reading) => reading.articleId)).toEqual([KEYS, INVITE]);
    expect((await world.readings.latestOf(ANA, OTHER_PRODUCT.toUpperCase(), 10)).map((reading) => reading.readAt)).toEqual([at('09:30')]);
    expect(await latest('nada')).toEqual([]);
    expect(await world.readings.latestOf(ANA, 'nada', 10)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => latest())).toEqual([]);
  });

  it('never crosses an organization', async () => {
    await read(KEYS, '09:00');
    await inTenant(OTHER_TENANT_ID, () => opened(TICKET, '09:10'));
    await opened(NEXT_TICKET, '09:10');
    expect(await world.readings.ofTicket(TICKET)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => world.readings.ofTicket(NEXT_TICKET))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => world.readings.countByProduct(ANA, [PRODUCT]))).toEqual(new Map());
  });
}
