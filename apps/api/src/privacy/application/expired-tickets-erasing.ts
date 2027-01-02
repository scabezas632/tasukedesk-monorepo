import type { AppLogger } from '../../shared/application/app-logger.js';
import type { TicketCuts } from '../domain/data-retention.js';
import { heldBackNow } from './held-back.js';
import type { HeldBackDeps } from './held-back.js';
import type { ExpiredTickets } from './ports/expired-tickets.js';
import type { ErasureTarget, PersonalDataHolders } from './ports/personal-data-holder.js';
import { failureOf, SOMETHING_LEFT } from './retention-applying.js';
import type { RetentionStep, RetentionStepInput, RetentionStepOutcome } from './retention-applying.js';

/** How many tickets one run erases before it lets another task run. */
export const TICKET_BATCH = 25;

export interface EraseExpiredTicketsDeps extends HeldBackDeps {
  readonly expired: Pick<ExpiredTickets, 'next' | 'stillDue'>;
  readonly holders: PersonalDataHolders;
  readonly logger: AppLogger;
  /** Tests use small ones. */
  readonly batch?: number;
}

/**
 * ADR-0191 §6: the tickets whose period is over lose what an erasure takes from them (§4), in every context. Each run erases the ones that the run before chose, and chooses the next:
 * once its ticket is erased nobody would find what is left of it elsewhere, so what is begun is written down before it begins.
 *
 * One that could not be finished is tried again with the next ones, and never hides them. When as many as a batch could not, something is wrong for all: the day ends there.
 */
export class EraseExpiredTickets implements RetentionStep {
  readonly kind = 'TICKETS';

  constructor(private readonly deps: EraseExpiredTicketsDeps) {}

  async run({ cuts: { tickets: cuts }, at, begun }: RetentionStepInput): Promise<RetentionStepOutcome> {
    const { expired, batch = TICKET_BATCH } = this.deps;
    const holding = heldBackNow(this.deps);
    const { tickets: held } = await holding();
    /** Somebody may ask for theirs, or an officer keep it, while the ones before it are erased. One that was held from the start and is due was erased already, and has to be finished. */
    const heldMeanwhile = async (ticketId: string): Promise<boolean> => !held.includes(ticketId) && (await holding()).tickets.includes(ticketId);
    const due = await expired.stillDue(begun, cuts, held);
    const left: string[] = [];
    for (const ticketId of due) if ((await heldMeanwhile(ticketId)) || !(await this.erase(ticketId, cuts, at))) left.push(ticketId);
    const next = left.length >= batch ? [] : await expired.next(cuts, [...held, ...left], batch - left.length);
    return { deleted: due.length - left.length, more: next.length > 0, begun: [...left, ...next] };
  }

  /** `false` when something of it is left. The ticket goes first: while it is not erased, nobody else touches what is theirs of it. */
  private async erase(ticketId: string, over: TicketCuts, at: Date): Promise<boolean> {
    const target: ErasureTarget = { contactIds: [], addresses: [], erased: [ticketId], inCopy: [], texts: [], kept: [], at, over };
    try {
      const erased = await this.deps.holders.eraseEverywhere(target);
      if (!erased) this.deps.logger.error('retention_ticket_failed', { ticketId, reason: SOMETHING_LEFT });
      return erased;
    } catch (error) {
      this.deps.logger.error('retention_ticket_failed', { ticketId, reason: failureOf(error) });
      return false;
    }
  }
}
