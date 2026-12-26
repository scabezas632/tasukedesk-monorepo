import type { ArticleIndicator, ArticleTally, TicketTopicCount, Topic } from '@tasuke/sdk';
import { topicPath } from './topic-tree';

/** ADR-0170 §4: of those who answered «¿Resolvió tu consulta?», the percentage that said yes; `null` while nobody has. */
export function resolvedPercent({ resolved, unresolved }: Pick<ArticleTally, 'resolved' | 'unresolved'>): number | null {
  const answered = resolved + unresolved;
  return answered === 0 ? null : Math.round((100 * resolved) / answered);
}

/** Who opened it and left without answering: counted apart, never as resolved. */
export const unanswered = ({ opened, resolved, unresolved }: Pick<ArticleTally, 'opened' | 'resolved' | 'unresolved'>): number => Math.max(0, opened - resolved - unresolved);

export const MAX_UNCOVERED_TOPICS = 10;
export interface UncoveredTopic {
  readonly id: string;
  readonly path: readonly string[];
  readonly count: number;
  readonly capped: boolean;
}

/**
 * ADR-0170 §4: the topics with the most tickets that have no published article of their own, in the order of the counts. A topic is not covered by the article of the one above it: the
 * customer who chooses it is offered that one, and nothing about their case. An archived topic can be given no article, so it is not missing one.
 */
export function uncoveredTopics(counts: readonly TicketTopicCount[], topics: readonly Topic[], articles: readonly Pick<ArticleIndicator, 'topicIds'>[], limit = MAX_UNCOVERED_TOPICS): UncoveredTopic[] {
  const covered = new Set(articles.flatMap(({ topicIds }) => topicIds));
  const open = new Set(topics.flatMap((topic) => (topic.archived || covered.has(topic.id) ? [] : [topic.id])));
  return counts
    .flatMap(({ topicId, count, capped }) => (topicId !== null && open.has(topicId) ? [{ id: topicId, path: topicPath(topics, topicId) ?? [], count, capped }] : []))
    .slice(0, limit);
}

/** `t` of vue-i18n as these words need it: `count` chooses the plural form. */
export type IndicatorSay = (key: string, named?: Record<string, unknown>, count?: number) => string;

export interface ArticleToImprove {
  readonly id: string;
  readonly title: string;
  /** Why, in one line. */
  readonly why: string;
  /** `review` when only the review asks for it, `view` when it is not published. */
  readonly action: 'edit' | 'review' | 'view';
}

const noes = ({ unresolved, academy }: ArticleIndicator): number => unresolved + academy.unresolved;
/** Published first; then the most «No» plus tickets; then the nearest review day; then the title. */
const byNeed = (a: ArticleIndicator, b: ArticleIndicator): number =>
  Number(b.published) - Number(a.published) || noes(b) + b.tickets - noes(a) - a.tickets || (a.reviewOn ?? '9999').localeCompare(b.reviewOn ?? '9999') || a.title.localeCompare(b.title);

/** The «No» and the tickets when they are why; else, for a review alone, what there is to know of the article. */
function whatHappened(item: ArticleIndicator, say: IndicatorSay): string {
  const { improve, academy, tickets } = item;
  const no = noes(item);
  const yes = item.resolved + academy.resolved;
  const answers = yes + no;
  const after = improve.includes('TICKETS');
  if (improve.includes('ANSWERS')) {
    const said = say(`dojo.indicators.improve.${academy.resolved + academy.unresolved > 0 ? 'unhelped' : 'unresolved'}`, { no, answers }, no);
    return after ? `${said}, ${say('dojo.indicators.improve.andTickets', { count: tickets }, tickets)}` : said;
  }
  if (after) return say('dojo.indicators.improve.tickets', { count: tickets }, tickets);
  if (answers > 0) return say('dojo.indicators.improve.helped', { yes, answers }, yes);
  const readings = item.opened + academy.opened;
  return readings > 0 ? say('dojo.indicators.improve.silent', { count: readings }, readings) : say('dojo.indicators.improve.unread');
}

/** ADR-0170 §4: what «Qué mejorar» lists, in its order. The API says which signs each article gives; here they are only put into words. */
export function articlesToImprove(items: readonly ArticleIndicator[], { say, date }: { readonly say: IndicatorSay; readonly date: (day: string) => string }): ArticleToImprove[] {
  return items
    .filter(({ improve }) => improve.length > 0)
    .sort(byNeed)
    .map((item) => {
      const { articleId, title, published, improve, reviewOn } = item;
      const sentences = [whatHappened(item, say)];
      const review = improve.find((sign) => sign === 'REVIEW_DUE' || sign === 'REVIEW_OVERDUE');
      if (review !== undefined && reviewOn !== null) sentences.push(say(`dojo.indicators.improve.${review === 'REVIEW_OVERDUE' ? 'overdue' : 'due'}`, { date: date(reviewOn) }));
      if (!published) sentences.push(say('dojo.indicators.improve.unpublished'));
      return { id: articleId, title, why: sentences.join('. '), action: !published ? 'view' : improve.every((sign) => sign === review) ? 'review' : 'edit' };
    });
}

/** The days of a period as the API is asked for it: from a local midnight to the one after the last day, so a change of clocks leaves a whole number all the same. */
export const periodDays = ({ from, to }: { readonly from: string; readonly to: string }): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The line under the title: what there is to write and to improve in those days. `topics` is absent when they cannot be told. */
export function headline(say: IndicatorSay, { days, topics, articles }: { readonly days: number; readonly topics: number | undefined; readonly articles: number }): string {
  const when = { days: say('dojo.indicators.head.days', { count: days }, days) };
  const things = [
    ...(topics ? [{ count: topics, words: say('dojo.indicators.head.write', { count: topics }, topics) }] : []),
    ...(articles > 0 ? [{ count: articles, words: say('dojo.indicators.head.improve', { count: articles }, articles) }] : []),
  ];
  const [first, second] = things;
  if (first === undefined) return say(`dojo.indicators.head.${topics === undefined ? 'nothingToImprove' : 'nothing'}`, when);
  const said = second === undefined ? first.words : say('dojo.indicators.head.both', { first: first.words, second: second.words });
  return say('dojo.indicators.head.said', { ...when, there: say('dojo.indicators.head.there', { things: said }, first.count) });
}
