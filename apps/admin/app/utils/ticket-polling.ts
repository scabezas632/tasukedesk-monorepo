/** How often the open ticket's poll ticks: often enough to follow a reply on its way (inside its undo window or being sent). */
export const TICKET_POLL_INTERVAL_MS = 2_000;
/** How often a quiet open ticket is read again, so a new message shows up without a reload. */
export const TICKET_REFRESH_INTERVAL_MS = 10_000;

export type TicketPollStep = 'follow-common-reply' | 'refresh' | 'wait';

export interface TicketPollInput {
  /** A common reply sent from this ticket is still being prepared. */
  readonly following: boolean;
  /** A reply of the ticket is scheduled or being sent. */
  readonly awaitingDelivery: boolean;
  /** When the ticket on screen was last read (ms since the epoch). */
  readonly lastReadAt: number;
  readonly now: number;
}

/** What one tick of the open ticket's poll does: follow a common reply, read the ticket again, or wait for the next tick. */
export function ticketPollStep({ following, awaitingDelivery, lastReadAt, now }: TicketPollInput): TicketPollStep {
  if (following) return 'follow-common-reply';
  if (awaitingDelivery || now - lastReadAt >= TICKET_REFRESH_INTERVAL_MS) return 'refresh';
  return 'wait';
}
