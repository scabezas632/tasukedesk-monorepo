import { afterEach, describe, expect, it } from 'vitest';
import type { TicketTopicCount, Topic } from '@tasuke/sdk';
import type { ArticleIndicator } from '@tasuke/sdk';
import { i18n, setLocale } from '../../test-support/setup';
import { MAX_UNCOVERED_TOPICS, articlesToImprove, headline, periodDays, resolvedPercent, unanswered, uncoveredTopics } from '../article-indicators';
import type { IndicatorSay } from '../article-indicators';

const tally = (overrides: object = {}) => ({ shown: 10, opened: 6, resolved: 2, unresolved: 1, tickets: 1, ...overrides });

/** ADR-0170 §4: what the editor reads of the articles. */
describe('how an article did', () => {
  it('is the share of «Sí» among those who answered, and nothing while nobody did', () => {
    expect(resolvedPercent(tally())).toBe(67);
    expect(resolvedPercent(tally({ resolved: 0 }))).toBe(0);
    expect(resolvedPercent(tally({ resolved: 0, unresolved: 0 }))).toBeNull();
  });

  it('counts whoever left without answering apart, never as a yes', () => {
    expect(unanswered(tally())).toBe(3);
    expect(unanswered(tally({ opened: 3 }))).toBe(0);
  });
});

describe('the topics without an article', () => {
  const topic = (id: string, name: string, parentTopicId: string | null = null, archived = false): Topic => ({ id, productId: 'p1', name, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived });
  const count = (topicId: string | null, tickets: number, capped = false): TicketTopicCount => ({ topicId, count: tickets, capped });
  const TOPICS = [topic('t1', 'Cuenta'), topic('t2', 'Clave', 't1'), topic('t3', 'Pagos'), topic('t4', 'Vieja', null, true)];

  it('are those with tickets that no published article names, by their path and in the order they come', () => {
    expect(uncoveredTopics([count('t2', 1000, true), count(null, 40), count('t3', 9), count('t1', 2)], TOPICS, [{ topicIds: ['t3'] }, { topicIds: [] }])).toEqual([
      { id: 't2', path: ['Cuenta', 'Clave'], count: 1000, capped: true },
      { id: 't1', path: ['Cuenta'], count: 2, capped: false },
    ]);
  });

  it('say that a topic lacks its own article even where the one above it has one', () => {
    expect(uncoveredTopics([count('t2', 5)], TOPICS, [{ topicIds: ['t1'] }]).map(({ id }) => id)).toEqual(['t2']);
  });

  it('leave out what no article may have: an archived topic, or one the product does not have', () => {
    expect(uncoveredTopics([count('t4', 9), count('other', 3)], TOPICS, [])).toEqual([]);
  });

  it('are the first ones only, unless all of them are asked for', () => {
    const many = Array.from({ length: MAX_UNCOVERED_TOPICS + 5 }, (_, index) => topic(`m${index}`, `Tema ${index}`));
    expect(uncoveredTopics(many.map(({ id }) => count(id, 1)), many, []).map(({ id }) => id)).toEqual(many.slice(0, MAX_UNCOVERED_TOPICS).map(({ id }) => id));
    expect(uncoveredTopics(many.map(({ id }) => count(id, 1)), many, [], Infinity)).toHaveLength(many.length);
  });
});

const say: IndicatorSay = (key, named = {}, count) => (count === undefined ? i18n.global.t(key, named) : i18n.global.t(key, named, count));
const NONE = { opened: 0, resolved: 0, unresolved: 0 };
const article = (title: string, over: Partial<ArticleIndicator> = {}): ArticleIndicator => ({ articleId: title, title, published: true, topicIds: [], shown: 0, ...NONE, tickets: 0, academy: NONE, reviewOn: '2027-06-24', improve: [], ...over });
const listed = (...items: ArticleIndicator[]) => articlesToImprove(items, { say, date: (day) => `[${day}]` });
const why = (over: Partial<ArticleIndicator>): string => listed(article('A', over))[0]?.why ?? '';

describe('the articles to improve', () => {
  afterEach(() => setLocale('es'));

  it('are those with a sign: published first, then the most «No» and tickets, the nearest review, and the title', () => {
    const items = [
      article('Sin señales'),
      article('Archivado', { published: false, reviewOn: null, unresolved: 9, improve: ['ANSWERS'] }),
      article('Zeta', { improve: ['REVIEW_OVERDUE'], reviewOn: '2026-12-26' }),
      article('Beta', { improve: ['REVIEW_DUE'], reviewOn: '2026-12-30' }),
      article('Alfa', { improve: ['REVIEW_DUE'], reviewOn: '2026-12-30' }),
      article('Dos', { improve: ['ANSWERS'], unresolved: 1, academy: { opened: 1, resolved: 0, unresolved: 1 } }),
      article('Tres', { improve: ['TICKETS'], unresolved: 1, tickets: 2, opened: 4 }),
    ];
    expect(listed(...items).map(({ title }) => title)).toEqual(['Tres', 'Dos', 'Zeta', 'Alfa', 'Beta', 'Archivado']);
  });

  it('offer to edit, to review when only the review asks, and to see one that is not published', () => {
    expect(listed(article('A', { improve: ['ANSWERS', 'REVIEW_OVERDUE'], unresolved: 1 }))[0]?.action).toBe('edit');
    for (const sign of ['REVIEW_DUE', 'REVIEW_OVERDUE'] as const) expect(listed(article('A', { improve: [sign] }))[0]?.action).toBe('review');
    expect(listed(article('A', { improve: ['TICKETS'], published: false }))[0]?.action).toBe('view');
  });

  it('say the «No» and the tickets after them', () => {
    expect(why({ improve: ['ANSWERS', 'TICKETS'], opened: 4, resolved: 2, unresolved: 2, tickets: 2 })).toBe('2 de 4 dijeron que no resolvió, y hubo 2 tickets después');
    expect(why({ improve: ['ANSWERS', 'TICKETS'], opened: 1, unresolved: 1, tickets: 1 })).toBe('1 de 1 dijo que no resolvió, y hubo 1 ticket después');
    expect(why({ improve: ['ANSWERS'], unresolved: 1, academy: { opened: 2, resolved: 1, unresolved: 1 } })).toBe('2 de 3 dijeron que no les sirvió');
    expect(why({ improve: ['ANSWERS'], resolved: 1, academy: { opened: 1, resolved: 1, unresolved: 1 } })).toBe('1 de 3 dijo que no le sirvió');
    expect(why({ improve: ['TICKETS'], opened: 5, tickets: 1 })).toBe('1 ticket después de leerlo');
    expect(why({ improve: ['TICKETS'], opened: 5, tickets: 3 })).toBe('3 tickets después de leerlo');
  });

  it('say, for a review alone, what there is to know and until when', () => {
    expect(why({ improve: ['REVIEW_DUE'], reviewOn: '2026-12-26', opened: 4, academy: { opened: 2, resolved: 0, unresolved: 0 } })).toBe('6 lecturas y nadie dijo si sirvió. Hay que revisarlo antes del [2026-12-26]');
    expect(why({ improve: ['REVIEW_DUE'], reviewOn: '2026-12-25', opened: 1 })).toBe('1 lectura y nadie dijo si sirvió. Hay que revisarlo antes del [2026-12-25]');
    expect(why({ improve: ['REVIEW_OVERDUE'], reviewOn: '2026-12-20', resolved: 5, academy: { opened: 1, resolved: 0, unresolved: 1 } })).toBe('5 de 6 dijeron que sirvió. Su revisión venció el [2026-12-20]');
    expect(why({ improve: ['REVIEW_OVERDUE'], reviewOn: '2026-12-20', resolved: 1 })).toBe('1 de 1 dijo que sirvió. Su revisión venció el [2026-12-20]');
    expect(why({ improve: ['REVIEW_DUE'], reviewOn: '2026-12-26' })).toBe('Nadie lo leyó en este periodo. Hay que revisarlo antes del [2026-12-26]');
  });

  it('say last that it is not published any more', () => {
    expect(why({ improve: ['TICKETS'], published: false, reviewOn: null, opened: 1, tickets: 1 })).toBe('1 ticket después de leerlo. Ya no está publicado');
  });

  it('are worded in English with the same parts, each form agreeing', () => {
    setLocale('en');
    expect(why({ improve: ['ANSWERS', 'TICKETS'], opened: 4, resolved: 2, unresolved: 2, tickets: 1 })).toBe('2 of 4 said it did not solve their request, and 1 ticket followed');
    expect(why({ improve: ['ANSWERS'], resolved: 1, academy: { opened: 1, resolved: 0, unresolved: 1 } })).toBe('1 of 2 said it did not help');
    expect(why({ improve: ['TICKETS'], published: false, opened: 2, tickets: 2 })).toBe('2 tickets after reading it. It is no longer published');
    expect(why({ improve: ['REVIEW_OVERDUE'], opened: 1, reviewOn: '2026-12-20' })).toBe('1 reading and nobody said whether it helped. Its review was due on [2026-12-20]');
    expect(why({ improve: ['REVIEW_DUE'], resolved: 2, reviewOn: '2026-12-26' })).toBe('2 of 2 said it helped. Review it before [2026-12-26]');
    expect(why({ improve: ['REVIEW_DUE'], reviewOn: '2026-12-26' })).toBe('Nobody read it in this period. Review it before [2026-12-26]');
  });
});

describe('the sentence of the head', () => {
  afterEach(() => setLocale('es'));
  const said = (topics: number | undefined, articles: number, days = 30): string => headline(say, { days, topics, articles });

  it('counts the days of a period, both ends included', () => {
    expect(periodDays({ from: '2026-11-26T03:00:00.000Z', to: '2026-12-26T03:00:00.000Z' })).toBe(30);
  });

  it.each<[number | undefined, number, string, string]>([
    [2, 3, 'En estos 30 días hay 2 temas por escribir y 3 artículos por mejorar.', 'In these 30 days there are 2 topics to write about and 3 articles to improve.'],
    [1, 1, 'En estos 30 días hay 1 tema por escribir y 1 artículo por mejorar.', 'In these 30 days there is 1 topic to write about and 1 article to improve.'],
    [2, 0, 'En estos 30 días hay 2 temas por escribir.', 'In these 30 days there are 2 topics to write about.'],
    [1, 0, 'En estos 30 días hay 1 tema por escribir.', 'In these 30 days there is 1 topic to write about.'],
    [0, 3, 'En estos 30 días hay 3 artículos por mejorar.', 'In these 30 days there are 3 articles to improve.'],
    [undefined, 1, 'En estos 30 días hay 1 artículo por mejorar.', 'In these 30 days there is 1 article to improve.'],
    [0, 0, 'En estos 30 días no hay nada por escribir ni por mejorar.', 'In these 30 days there is nothing to write or to improve.'],
    [undefined, 0, 'En estos 30 días no hay nada por mejorar.', 'In these 30 days there is nothing to improve.'],
  ])('says of %s topics and %s articles what there is, in both languages', (topics, articles, spanish, english) => {
    expect(said(topics, articles)).toBe(spanish);
    setLocale('en');
    expect(said(topics, articles)).toBe(english);
  });

  it('speaks of one day as one', () => {
    expect(said(1, 0, 1)).toBe('En este día hay 1 tema por escribir.');
    setLocale('en');
    expect(said(1, 0, 1)).toBe('On this day there is 1 topic to write about.');
  });
});
