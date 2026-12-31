import type { PersonMarks } from '../../domain/erasure-plan.js';

/**
 * The contexts that erase a customer from their own collections (ADR-0191 §4), in the order they do it. The tickets go first: one that was opened again stops the
 * erasure before anything else is gone. The contacts go last: until then, the others still find the person by them.
 */
export const ERASING_CONTEXTS = ['ticketing', 'escalations', 'satisfaction', 'knowledge', 'notifications', 'contacts'] as const;
export type ErasingContext = (typeof ERASING_CONTEXTS)[number];

/** What one erasure reaches, as it was when it started: once a ticket has no contact, nothing would find it again. */
export interface ErasureTarget extends PersonMarks {
  /** Their tickets and the copies of them, which lose every text. */
  readonly erased: readonly string[];
  /** The tickets of somebody else, which lose only what the person wrote and their addresses. */
  readonly inCopy: readonly string[];
  /** The ones the officer left out: nobody touches them. */
  readonly kept: readonly string[];
  /** The messages in `inCopy` that others wrote and that lose their text too. */
  readonly texts: readonly string[];
  readonly at: Date;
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
}
