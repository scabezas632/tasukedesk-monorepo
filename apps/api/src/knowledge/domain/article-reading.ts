import type { ArticleLanguage } from './article.js';

const HOUR_MS = 60 * 60 * 1000;

/** ADR-0170 §4: a customer writes a ticket «after reading» when they opened the article at most a day before. */
export const TICKET_OPENED_AFTER_MS = 24 * HOUR_MS;

/** ADR-0170 §10, decided by the owner on 2026-12-24: what a customer read is forgotten twelve months later. */
export const READING_RETENTION_SECONDS = 365 * 24 * 60 * 60;

/** ADR-0170 §10: how many of the last articles a person opened in a product the page of a contact tells. */
export const READINGS_OF_CONTACT = 10;

/** The start of the hour a moment is in: how many times an article was shown is counted by the hour. */
export const hourOf = (at: Date): Date => new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS);

/** Where a customer opened an article: in a request they were writing, which offered it to them (ADR-0170 §4), or in the academy (§2). Each asks them something of its own. */
export const ReadingPlace = { REQUEST: 'REQUEST', ACADEMY: 'ACADEMY' } as const;
export type ReadingPlace = (typeof ReadingPlace)[keyof typeof ReadingPlace];

/** That a customer opened an article, and what they answered to «¿Resolvió tu consulta?», in a request, or to «¿Te sirvió?», in the academy: `null` while they have not, which is never a yes. */
export interface ArticleReading {
  readonly articleId: string;
  readonly place: ReadingPlace;
  /** The last time they opened it there before a ticket. */
  readonly readAt: Date;
  readonly resolved: boolean | null;
  /** The one they read it in (ADR-0172 §7); absent for the original, of what was read before there were several. */
  readonly language?: ArticleLanguage | undefined;
}

/** How often an article was opened and what was answered. Whoever left it without an answer is in `opened` alone: that is never a yes. */
export interface AnswerTally {
  readonly opened: number;
  readonly resolved: number;
  readonly unresolved: number;
}

/** What the indicators count of the readings of an article (ADR-0170 §3, §4): those of the requests, and apart the ones of the academy, which nobody opened to avoid a ticket. */
export interface ReadingTally extends AnswerTally {
  /** The tickets opened in the day after reading it in a request. */
  readonly tickets: number;
  readonly academy: AnswerTally;
}

/** Each article once, as it was read last; the newest first. */
export function latestPerArticle<T extends ArticleReading>(readings: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  return [...readings].sort((a, b) => b.readAt.getTime() - a.readAt.getTime()).filter(({ articleId }) => !seen.has(articleId) && seen.add(articleId));
}
