import type { AppLogger } from '../../shared/application/app-logger.js';
import { heldBack } from './held-back.js';
import type { HeldBackDeps } from './held-back.js';
import type { IdleContact, IdleContacts } from './ports/idle-contacts.js';
import type { PeopleWithTickets } from './ports/person-tickets.js';
import type { PersonalDataHolders } from './ports/personal-data-holder.js';
import { failureOf } from './retention-applying.js';
import type { RetentionStep, RetentionStepInput, RetentionStepOutcome } from './retention-applying.js';

/** How many contacts are erased together. */
export const CONTACT_BATCH = 100;

export interface EraseIdleContactsDeps extends HeldBackDeps {
  readonly idle: IdleContacts;
  readonly personTickets: HeldBackDeps['personTickets'] & PeopleWithTickets;
  readonly holders: PersonalDataHolders;
  readonly logger: AppLogger;
  /** Tests use small ones. */
  readonly batch?: number;
}

/**
 * ADR-0191 §6: the contacts without tickets that did nothing for longer than their period, with everything of theirs in every context. Who has a ticket waits until that one is erased:
 * a message of theirs in it would be left without anybody to ask for it.
 *
 * They go together, because finding who takes part in a ticket walks the messages of the organization. When something fails they go one by one, so that only the one that fails waits,
 * and never hides the ones behind them.
 * The contact itself is the last thing to go, so whoever was left half done is found again the next day.
 */
export class EraseIdleContacts implements RetentionStep {
  readonly kind = 'CONTACTS';

  constructor(private readonly deps: EraseIdleContactsDeps) {}

  async run({ cuts: { contactsBefore }, at }: RetentionStepInput): Promise<RetentionStepOutcome> {
    const { idle, personTickets, batch = CONTACT_BATCH } = this.deps;
    await idle.startCounting(at);
    const { contacts: held } = await heldBack(this.deps);
    let deleted = 0;
    let failed = 0;
    for (let page = await idle.next(contactsBefore, batch); page.length > 0; page = await idle.next(contactsBefore, batch, page.at(-1))) {
      const staying = new Set([...held, ...(await personTickets.whoHasTickets(page))]);
      const going = page.filter(({ contactId }) => !staying.has(contactId));
      const gone = await this.erase(going, contactsBefore, at);
      deleted += gone;
      if (deleted >= batch) return { deleted, more: true };
      failed += going.length - gone;
      if (failed >= batch) break; // something is wrong for all
    }
    return { deleted, more: false };
  }

  private async erase(people: readonly IdleContact[], idleBefore: Date, at: Date): Promise<number> {
    if (people.length === 0) return 0;
    if (await this.erased(people, idleBefore, at)) return people.length;
    if (people.length === 1) return 0;
    let gone = 0;
    for (const person of people) if (await this.erased([person], idleBefore, at)) gone += 1;
    return gone;
  }

  private async erased(people: readonly IdleContact[], idleBefore: Date, at: Date): Promise<boolean> {
    const [contactIds, addresses] = [people.map(({ contactId }) => contactId), people.map(({ address }) => address)];
    try {
      return await this.deps.holders.eraseEverywhere({ contactIds, addresses, erased: [], inCopy: [], texts: [], kept: [], at, idleBefore });
    } catch (error) {
      const [contactId, ...others] = contactIds;
      if (contactId !== undefined && others.length === 0) this.deps.logger.error('retention_contact_failed', { contactId, reason: failureOf(error) });
      return false;
    }
  }
}
