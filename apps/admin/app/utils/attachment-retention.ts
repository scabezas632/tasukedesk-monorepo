import type { AttachmentRetention, AttachmentRetentionPreview, AttachmentRetentionStartsFrom } from '@tasuke/sdk';

/** ADR-0072 §5: whole days, from a week to ten years, checked here so the administrator hears it at once; the API still decides (422 INVALID_ATTACHMENT_RETENTION_DATA). */
export const RETENTION_DAYS = { min: 7, max: 3650 } as const;

/** ADR-0072 §6: where the term starts, in the order the page offers them. There is no «keep forever». */
export const RETENTION_STARTS = ['TICKET_RESOLVED', 'UPLOADED'] as const satisfies readonly AttachmentRetentionStartsFrom[];

/** The days typed in the form, or `undefined` when they are not a whole number in range. */
export function parseRetentionDays(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const days = Number(trimmed);
  return days >= RETENTION_DAYS.min && days <= RETENTION_DAYS.max ? days : undefined;
}

/**
 * ADR-0072 §10: deleting is irreversible, so the panel shows the count and asks before the first save (from then on the expiry deletes) and before any save that
 * deletes files at the next run (a shorter term or another start). A change that deletes nothing, such as a longer term, is saved without asking.
 */
export const asksConfirmation = (retention: Pick<AttachmentRetention, 'configured'>, preview: Pick<AttachmentRetentionPreview, 'count'>): boolean => !retention.configured || preview.count > 0;
