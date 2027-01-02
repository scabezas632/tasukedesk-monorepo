import type { ExternalCopy, ExternalDestination } from './external-erasure.js';

/** Why Tasuke Desk left a copy to a person. `NOT_KNOWN`: nobody wrote down what it takes to find it. `FAILED`: it was tried for a day. */
export const REMOVAL_STOPS = ['PEOPLE_WROTE', 'DISCONNECTED', 'NOT_ALLOWED', 'NOT_KNOWN', 'FAILED'] as const;
export type RemovalStop = (typeof REMOVAL_STOPS)[number];

/** What an integration needs to find its copy once the ticket is erased: ids of its service, and nothing else. Nobody but that integration reads it. */
export type ExternalTrace = Readonly<Record<string, string | readonly string[]>>;

/**
 * One copy that Tasuke Desk has to remove outside (ADR-0191 §7), written down before its ticket is erased: afterwards nobody would find it. It goes away with the copy; the ones of
 * a request stay until its destination is settled, to say how far it got.
 */
export interface ExternalRemoval extends ExternalCopy {
  readonly id: string;
  /** `null` for a ticket whose period was over (§6): nobody asked for it. */
  readonly requestId: string | null;
  readonly destination: ExternalDestination;
  readonly trace: ExternalTrace;
  /** The whole issue of Linear goes, and not only what it says. */
  readonly deleteIssue: boolean;
  readonly state: 'PENDING' | 'REMOVED' | 'STOPPED';
  /** Of one that stopped. One of an expired ticket that nobody knows how to find has it from the start: it stops as soon as its ticket is erased. */
  readonly reason: RemovalStop | null;
  /** Grows each time somebody asks for it again: what an earlier round answers does not count. */
  readonly round: number;
  readonly createdAt: Date;
}

/** What nobody could remove of the tickets whose period was over, together when it is for the same reason. */
export interface StoppedCopies {
  readonly destination: ExternalDestination;
  readonly reason: RemovalStop;
  readonly count: number;
  /** The first ones. */
  readonly copies: readonly ExternalRemoval[];
}
