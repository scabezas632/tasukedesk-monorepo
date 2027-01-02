import type { Option } from '../../../shared/kernel/result.js';
import type { ExternalDestination } from '../../domain/external-erasure.js';
import type { ExternalRemoval, RemovalStop, StoppedCopies } from '../../domain/external-removal.js';

export type RemovalEnd = { readonly state: 'REMOVED' } | { readonly state: 'STOPPED'; readonly reason: RemovalStop };

/** Some of the copies that stopped: the ones of a request in one destination, or the ones of expired tickets that stopped there for one reason. */
export type StoppedOnes = { readonly requestId: string; readonly destination: ExternalDestination } | { readonly requestId: null; readonly destination: ExternalDestination; readonly reason: RemovalStop };

/** The copies that Tasuke Desk has to remove outside (ADR-0191 §7). Every write joins the unit of work it is called in. */
export interface ExternalRemovals {
  add(removals: readonly ExternalRemoval[]): Promise<void>;
  findById(id: string): Promise<Option<ExternalRemoval>>;
  /** In the order they were written. */
  ofRequests(requestIds: readonly string[]): Promise<readonly ExternalRemoval[]>;
  /** The ones of a ticket whose period was over. */
  ofExpired(ticketId: string): Promise<readonly ExternalRemoval[]>;
  /** How it ended, only while that round is under way. */
  settle(removal: Pick<ExternalRemoval, 'id' | 'round'>, end: RemovalEnd): Promise<void>;
  /** Starts a new round of at most `limit` that stopped, and answers them as they are now. One whose trace nobody knows cannot be tried again. */
  again(which: StoppedOnes, limit: number): Promise<readonly ExternalRemoval[]>;
  forget(ids: readonly string[]): Promise<void>;
  /** Of these, the ones of expired tickets that stopped there for that reason. Answers how many there were. */
  forgetExpired(which: { readonly destination: ExternalDestination; readonly reason: RemovalStop; readonly ids: readonly string[] }): Promise<number>;
  /** What stopped of expired tickets, each with its first `limit` copies. */
  stoppedOfExpired(limit: number): Promise<readonly StoppedCopies[]>;
}
