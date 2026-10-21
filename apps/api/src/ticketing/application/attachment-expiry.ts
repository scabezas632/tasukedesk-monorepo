import { AttachmentRetentionStart } from '../domain/attachment.js';
import type { AttachmentRepository, ExpirableTotals } from '../domain/attachment.repository.js';
import type { RetentionStartedTicket, TicketRepository } from '../domain/ticket.repository.js';

const DAY_MS = 86_400_000;
/** Tickets per page of the walk over the resolved ones: each page is one count of their files. */
const TICKET_PAGE = 500;

/** The two values that decide which files expire (ADR-0072 §5, §6). */
export interface AttachmentExpiryPolicy {
  readonly days: number;
  readonly startsFrom: AttachmentRetentionStart;
}

/**
 * ADR-0072 §7: the instant before which a file's retention is over: `now` minus the days of the policy. The ONE place it is computed, for the preview the
 * administrator confirms and for the expiry that deletes, so they cannot disagree.
 */
export const expiryCutoffOf = (policy: Pick<AttachmentExpiryPolicy, 'days'>, now: Date): Date => new Date(now.getTime() - policy.days * DAY_MS);

/**
 * ADR-0072 §7, §10: how many `LINKED` files, and how many bytes, have outlived the policy at `now`. `UPLOADED`: one count of the files uploaded before the
 * cutoff. `TICKET_RESOLVED`: the walk over the tickets whose retention started before the cutoff, a page at a time, summing the files of each page.
 */
export class ExpirableAttachmentsCounter {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findRetentionStartedBefore'>,
    private readonly attachments: Pick<AttachmentRepository, 'countExpirable'>,
    private readonly ticketPage = TICKET_PAGE,
  ) {}

  async count(policy: AttachmentExpiryPolicy, now: Date): Promise<ExpirableTotals> {
    const cutoff = expiryCutoffOf(policy, now);
    switch (policy.startsFrom) {
      case AttachmentRetentionStart.UPLOADED:
        return this.attachments.countExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: cutoff });
      case AttachmentRetentionStart.TICKET_RESOLVED:
        return this.countOfResolvedTickets(cutoff);
    }
  }

  private async countOfResolvedTickets(cutoff: Date): Promise<ExpirableTotals> {
    let totals: ExpirableTotals = { count: 0, bytes: 0 };
    let after: RetentionStartedTicket | undefined;
    for (;;) {
      const page = await this.tickets.findRetentionStartedBefore(cutoff, this.ticketPage, after);
      if (page.length === 0) return totals;
      const files = await this.attachments.countExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: page.map((ticket) => ticket.id) });
      totals = { count: totals.count + files.count, bytes: totals.bytes + files.bytes };
      if (page.length < this.ticketPage) return totals;
      after = page.at(-1);
    }
  }
}
