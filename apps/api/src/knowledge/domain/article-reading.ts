/** ADR-0170 §4: a customer writes a ticket «after reading» when they opened the article at most a day before. */
export const TICKET_OPENED_AFTER_MS = 24 * 60 * 60 * 1000;

/** ADR-0170 §10, decided by the owner on 2026-12-24: what a customer read is forgotten twelve months later. */
export const READING_RETENTION_SECONDS = 365 * 24 * 60 * 60;

/** That a customer opened an article, and what they answered to «¿Resolvió tu consulta?»: `null` while they have not, which is never a yes. */
export interface ArticleReading {
  readonly articleId: string;
  /** The last time they opened it before a ticket. */
  readonly readAt: Date;
  readonly resolved: boolean | null;
}

/** Each article once, as it was read last; the newest first. */
export function latestPerArticle<T extends ArticleReading>(readings: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  return [...readings].sort((a, b) => b.readAt.getTime() - a.readAt.getTime()).filter(({ articleId }) => !seen.has(articleId) && seen.add(articleId));
}
