import type { TicketListItemPriority } from '@tasuke/sdk';

export type Priority = TicketListItemPriority;
export type BandTone = 'urgent' | 'high' | 'normal' | 'low';

/** The four steps of the triage scale. The tone names a color token in the stylesheet; the scale is reserved for priority and is never a button, a status or an ornament. */
const TONES: Readonly<Record<Priority, BandTone>> = { URGENT: 'urgent', HIGH: 'high', NORMAL: 'normal', LOW: 'low' };

export const bandTone = (priority: Priority): BandTone => TONES[priority];

export type WaitUnit = 'minute' | 'hour' | 'day';
export interface Wait {
  readonly unit: WaitUnit;
  readonly count: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time since the last message as a whole count of the largest unit that fits: minutes under an hour, hours under a day, then days. Never negative; an unreadable date reads as zero minutes. */
export function waitSince(lastMessageAt: string, now: number): Wait {
  const since = Date.parse(lastMessageAt);
  const elapsed = Number.isNaN(since) ? 0 : Math.max(0, now - since);
  if (elapsed >= DAY) return { unit: 'day', count: Math.floor(elapsed / DAY) };
  if (elapsed >= HOUR) return { unit: 'hour', count: Math.floor(elapsed / HOUR) };
  return { unit: 'minute', count: Math.floor(elapsed / MINUTE) };
}

/** ADR-0024: a discarded ticket can be restored for 30 days after the discard, the exact instant included. */
export const RESTORE_WINDOW_DAYS = 30;

/** The end of the window, or none (and not expired) when the discard date cannot be read: the stamp then says nothing about a deadline rather than failing. */
export function restoreDeadline(discardedAt: string, now: number): { readonly deadline: string | undefined; readonly expired: boolean } {
  const end = Date.parse(discardedAt) + RESTORE_WINDOW_DAYS * DAY;
  if (Number.isNaN(end)) return { deadline: undefined, expired: false };
  return { deadline: new Date(end).toISOString(), expired: now > end };
}
