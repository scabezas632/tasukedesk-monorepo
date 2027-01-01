import type { TicketCuts } from '../../domain/data-retention.js';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext, ErasureReach } from '../../domain/erasure-run.js';

/** What each context is told to erase. */
export interface ErasureTarget extends ErasureReach {
  /** The ones the officer left out: nobody touches them. */
  readonly kept: readonly string[];
  readonly at: Date;
  /**
   * It was erased before and a backup brought it back (ADR-0191 §8). A ticket that was still open in that backup is erased too, and closed: nobody is attending it, because it was
   * solved before the erasure started.
   */
  readonly restored?: true;
  /** Nobody asked for it: the period of its tickets is over (ADR-0191 §6). One that is not over by these any more, because it was solved again, is left as it is. */
  readonly over?: TicketCuts;
  /** Nobody asked for it: those contacts did nothing since then (ADR-0191 §6). One that came back meanwhile stays. */
  readonly idleBefore?: Date;
}

/**
 * Implemented by each context that keeps data of a customer (ADR-0191 §4). It writes on its own collections only, in the organization in progress.
 */
export interface PersonalDataHolder {
  readonly context: ErasingContext;
  /** Erases the person. Said again, it finishes what was left and changes nothing else. */
  erase(target: ErasureTarget): Promise<void>;
  /** How many documents still hold something of the person: 0 once they are erased. It looks for them again, by what they are and not by what was done. */
  remaining(target: ErasureTarget): Promise<number>;
}

/** Filled when the module of each context is built. */
export class PersonalDataHolders {
  private readonly registered = new Map<ErasingContext, PersonalDataHolder>();

  register(holder: PersonalDataHolder): void {
    if (this.registered.has(holder.context)) throw new Error(`Two holders of personal data for ${holder.context}`);
    this.registered.set(holder.context, holder);
  }

  /** The one of a context. A context without one is a bug: its data would stay and nobody would know. */
  of(context: ErasingContext): PersonalDataHolder {
    const holder = this.registered.get(context);
    if (holder === undefined) throw new Error(`Nobody erases the personal data of ${context}`);
    return holder;
  }

  /** In every context, one after the other. `false` when something is left in one: then the next ones are not touched. */
  async eraseEverywhere(target: ErasureTarget): Promise<boolean> {
    for (const context of ERASING_CONTEXTS) {
      const holder = this.of(context);
      await holder.erase(target);
      if ((await holder.remaining(target)) > 0) return false;
    }
    return true;
  }
}
