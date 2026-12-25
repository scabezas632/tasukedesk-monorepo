const HOUR_MS = 60 * 60 * 1000;

/** ADR-0170 §4: a customer writes a ticket «after reading» when they opened the article at most a day before. */
export const TICKET_OPENED_AFTER_MS = 24 * HOUR_MS;

/** ADR-0170 §10, decided by the owner on 2026-12-24: what a customer read is forgotten twelve months later. */
export const READING_RETENTION_SECONDS = 365 * 24 * 60 * 60;

/** The start of the hour a moment is in: how many times an article was shown is counted by the hour. */
export const hourOf = (at: Date): Date => new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS);

/** That a customer opened an article, and what they answered to «¿Resolvió tu consulta?»: `null` while they have not, which is never a yes. */
export interface ArticleReading {
  readonly articleId: string;
  /** The last time they opened it before a ticket. */
  readonly readAt: Date;
  readonly resolved: boolean | null;
}

/** What the indicators count of the readings of an article (ADR-0170 §4). Whoever left it without an answer is in `opened` alone: that is never a yes. */
export interface ReadingTally {
  readonly opened: number;
  /** They said it solved their request. */
  readonly resolved: number;
  /** They said it did not. */
  readonly unresolved: number;
  /** The tickets opened in the day after reading it. */
  readonly tickets: number;
}

/** Each article once, as it was read last; the newest first. */
export function latestPerArticle<T extends ArticleReading>(readings: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  return [...readings].sort((a, b) => b.readAt.getTime() - a.readAt.getTime()).filter(({ articleId }) => !seen.has(articleId) && seen.add(articleId));
}
