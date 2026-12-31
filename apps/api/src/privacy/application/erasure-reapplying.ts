import { ERASING_CONTEXTS } from '../domain/erasure-run.js';
import type { ErasingContext } from '../domain/erasure-run.js';
import type { ErasureRegister, RegisteredErasure } from './ports/erasure-register.js';
import type { PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';
import type { ErasureTarget, PersonalDataHolders } from './ports/personal-data-holder.js';

export interface ErasureReapplyingDeps {
  readonly register: Pick<ErasureRegister, 'all' | 'reapplied'>;
  readonly holders: PersonalDataHolders;
  readonly people: Pick<PersonDirectory, 'byIds'>;
  readonly personTickets: Pick<PersonTickets, 'addressesIn'>;
}

/** What a context still has, or the name of what failed: its message could say of whom. */
export type LeftInContext = { readonly context: ErasingContext; readonly remaining: number } | { readonly context: ErasingContext; readonly failure: string };

export interface ReappliedErasure {
  readonly requestId: string;
  /** Empty when nothing is left of them. */
  readonly left: readonly LeftInContext[];
}

/**
 * Erases again, in the organization in progress, everybody who was erased (ADR-0191 §8): a restored backup brought them back. It goes over all of them, and not only over the ones
 * this database does not know, because a backup may bring back a part. One that fails does not stop the others.
 */
export class ReapplyErasures {
  constructor(private readonly deps: ErasureReapplyingDeps) {}

  async execute(): Promise<readonly ReappliedErasure[]> {
    const done: ReappliedErasure[] = [];
    for (const erasure of await this.deps.register.all()) {
      const left = await this.erase(await this.targetOf(erasure));
      if (left.length === 0) await this.deps.register.reapplied(erasure.requestId);
      done.push({ requestId: erasure.requestId, left });
    }
    return done;
  }

  /** The register keeps no address: theirs are the ones it recognises among those that came back. */
  private async targetOf({ at, contactIds, erased, inCopy, kept, texts, isTheirs }: RegisteredErasure): Promise<ErasureTarget> {
    const contacts = await this.deps.people.byIds(contactIds);
    const inTickets = await this.deps.personTickets.addressesIn([...erased, ...inCopy]);
    const addresses = [...new Set([...contacts.map(({ email }) => email), ...inTickets.filter(isTheirs)])].sort();
    return { at, contactIds, addresses, erased, inCopy, kept, texts, restored: true };
  }

  private async erase(target: ErasureTarget): Promise<readonly LeftInContext[]> {
    const left: LeftInContext[] = [];
    for (const context of ERASING_CONTEXTS) {
      const holder = this.deps.holders.of(context);
      try {
        await holder.erase(target);
        const remaining = await holder.remaining(target);
        if (remaining > 0) left.push({ context, remaining });
      } catch (error) {
        left.push({ context, failure: error instanceof Error ? error.name : 'unknown' });
      }
    }
    return left;
  }
}
