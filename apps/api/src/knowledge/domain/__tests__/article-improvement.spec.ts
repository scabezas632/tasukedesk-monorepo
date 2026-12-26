import { describe, expect, it } from 'vitest';
import { improvementSignsOf } from '../article-improvement.js';
import type { ImprovementSign } from '../article-improvement.js';
import type { ArticleReviewState } from '../article-review.js';
import type { ReadingTally } from '../article-reading.js';

const tally = ({ opened = 0, resolved = 0, unresolved = 0, tickets = 0, academy = {} }: Partial<Omit<ReadingTally, 'academy'>> & { readonly academy?: Partial<ReadingTally['academy']> } = {}): ReadingTally => ({
  opened,
  resolved,
  unresolved,
  tickets,
  academy: { opened: 0, resolved: 0, unresolved: 0, ...academy },
});

/** ADR-0170 §4: when an article is «por mejorar». */
describe('the signs that an article is to improve', () => {
  it.each<[string, Parameters<typeof tally>[0], ArticleReviewState | null, ImprovementSign[]]>([
    ['nothing was read or answered', {}, 'CURRENT', []],
    ['1 «No» of 3 answers is a third', { opened: 20, resolved: 2, unresolved: 1 }, 'CURRENT', ['ANSWERS']],
    ['1 «No» of 4 answers is less than a third', { opened: 20, resolved: 3, unresolved: 1 }, 'CURRENT', []],
    ['the answers of both places add up: 2 of 6', { opened: 20, resolved: 4, academy: { opened: 2, unresolved: 2 } }, 'CURRENT', ['ANSWERS']],
    ['the answers of both places add up: 1 of 4', { opened: 20, resolved: 1, unresolved: 1, academy: { opened: 2, resolved: 2 } }, 'CURRENT', []],
    ['only the academy said «No»', { academy: { opened: 1, unresolved: 1 } }, null, ['ANSWERS']],
    ['1 ticket in 10 readings of a request', { opened: 10, tickets: 1 }, 'CURRENT', ['TICKETS']],
    ['1 ticket in 11 readings of a request', { opened: 11, tickets: 1 }, 'CURRENT', []],
    ['the readings of the academy are no part of the share of tickets', { opened: 10, tickets: 1, academy: { opened: 90 } }, 'CURRENT', ['TICKETS']],
    ['with no reading in a request there is no share of tickets', { tickets: 1, academy: { opened: 3 } }, 'CURRENT', []],
    ['the review is near', {}, 'DUE', ['REVIEW_DUE']],
    ['the review day passed', {}, 'OVERDUE', ['REVIEW_OVERDUE']],
    ['the review is far', {}, 'CURRENT', []],
    ['there is no review: the article is not published', {}, null, []],
    ['all three, in their order', { opened: 2, unresolved: 2, tickets: 2 }, 'OVERDUE', ['ANSWERS', 'TICKETS', 'REVIEW_OVERDUE']],
  ])('%s', (_, counted, review, signs) => {
    expect(improvementSignsOf(tally(counted), review)).toEqual(signs);
  });
});
