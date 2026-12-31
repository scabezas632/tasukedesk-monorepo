import type { ErasureReach } from '../../domain/erasure-run.js';
import type { ErasureTraces } from './person-tickets.js';

/** What an erasure is going to reach, said before it erases anything. */
export interface ErasureNote extends ErasureReach {
  readonly requestId: string;
  readonly at: Date;
  readonly kept: readonly string[];
  readonly traces: ErasureTraces;
}

/** An erasure as the register remembers it: ids and a date. */
export interface RegisteredErasure extends Omit<ErasureReach, 'addresses'> {
  readonly requestId: string;
  readonly at: Date;
  readonly kept: readonly string[];
  /** Whether this database has it written down whole: otherwise a restored backup is from before it. */
  readonly here: boolean;
  /** Whether that address was one of the person's. The register keeps none, only what tells one apart from another. */
  readonly isTheirs: (address: string) => boolean;
}

/**
 * What was erased (ADR-0191 §8), of the organization in progress. It lives in the database and in a file outside it, because a backup of the database brings the people back and
 * loses who they were.
 */
export interface ErasureRegister {
  /** Writes down an erasure, in both places. Said again, it adds what is new and forgets nothing. */
  note(erasure: ErasureNote): Promise<void>;
  /** Every erasure that either place knows, the oldest first. */
  all(): Promise<readonly RegisteredErasure[]>;
  /** That one was erased again here: the database knows it from now on. */
  reapplied(requestId: string): Promise<void>;
}
