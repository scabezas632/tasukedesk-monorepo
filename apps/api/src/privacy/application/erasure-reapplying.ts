import { ERASING_CONTEXTS } from '../domain/erasure-run.js';
import type { ErasingContext } from '../domain/erasure-run.js';
import type { ErasureRegister, RegisteredErasure } from './ports/erasure-register.js';
import type { PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';
import type { ErasureTarget, PersonalDataHolders } from './ports/personal-data-holder.js';

export interface ErasureReapplyingDeps {
  readonly register: Pick<ErasureRegister, 'all' | 'reapplied'>;
  /** Whether that erasure began in this database and did not finish. One that was only waiting for its hour began in the database that a backup replaced. */
  readonly unfinished: { has(requestId: string): Promise<boolean> };
  readonly holders: PersonalDataHolders;
  readonly people: Pick<PersonDirectory, 'byIds'>;
  readonly personTickets: Pick<PersonTickets, 'addressesIn'>;
}

/**
 * What a context still has, or the name of what failed: its message could say of whom. `context` is `null` when it failed outside all of them, and `waiting` says that it was not
 * tried, because it says who the person is to the ones that are not done.
 */
export type LeftInContext =
  | { readonly context: ErasingContext; readonly remaining: number }
  | { readonly context: ErasingContext | null; readonly failure: string }
  | { readonly context: ErasingContext; readonly waiting: true };

export interface ReappliedErasure {
  readonly requestId: string;
  /** Empty when nothing is left of them. */
  readonly left: readonly LeftInContext[];
}

/**
 * The register keeps no address: only the contact and the tickets that came back say them. So those two go last, and only when nothing else is left: otherwise the next try would not
 * know what to look for. The tickets after the contact, because what is erased by address in a ticket is what that same ticket says.
 */
const SAY_THE_ADDRESSES: readonly ErasingContext[] = ['contacts', 'ticketing'];
const ORDER: readonly ErasingContext[] = [...ERASING_CONTEXTS.filter((context) => !SAY_THE_ADDRESSES.includes(context)), ...SAY_THE_ADDRESSES];

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

/**
 * Erases again, in the organization in progress, everybody who was erased (ADR-0191 §8): a restored backup brought them back. It goes over the ones this database knows too, because a
 * backup may bring back a part, except the ones that did not finish here: nobody brought anything back, a ticket of theirs may be in use, and the panel already asks to try them again.
 * One that fails does not stop the others.
 */
export class ReapplyErasures {
  constructor(private readonly deps: ErasureReapplyingDeps) {}

  async execute(): Promise<readonly ReappliedErasure[]> {
    const done: ReappliedErasure[] = [];
    for (const erasure of await this.deps.register.all()) {
      const { requestId } = erasure;
      try {
        if (erasure.here && (await this.deps.unfinished.has(requestId))) continue;
        const left = await this.erase(await this.targetOf(erasure));
        if (left.length === 0) await this.deps.register.reapplied(requestId);
        done.push({ requestId, left });
      } catch (error) {
        done.push({ requestId, left: [{ context: null, failure: nameOf(error) }] });
      }
    }
    return done;
  }

  /** Theirs are the addresses the register recognises among those that came back. */
  private async targetOf({ at, contactIds, erased, inCopy, kept, texts, isTheirs }: RegisteredErasure): Promise<ErasureTarget> {
    const contacts = await this.deps.people.byIds(contactIds);
    const inTickets = await this.deps.personTickets.addressesIn([...erased, ...inCopy]);
    const addresses = [...new Set([...contacts.map(({ email }) => email), ...inTickets.filter(isTheirs)])].sort();
    return { at, contactIds, addresses, erased, inCopy, kept, texts, restored: true };
  }

  private async erase(target: ErasureTarget): Promise<readonly LeftInContext[]> {
    const left: LeftInContext[] = [];
    for (const context of ORDER) {
      if (left.length > 0 && SAY_THE_ADDRESSES.includes(context)) {
        left.push({ context, waiting: true });
        continue;
      }
      const holder = this.deps.holders.of(context);
      try {
        await holder.erase(target);
        const remaining = await holder.remaining(target);
        if (remaining > 0) left.push({ context, remaining });
      } catch (error) {
        left.push({ context, failure: nameOf(error) });
      }
    }
    return left;
  }
}
