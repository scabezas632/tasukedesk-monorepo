import type { PersonMarks } from './erasure-plan.js';
import type { ExternalErasure, IssueEnding } from './external-erasure.js';

/**
 * The contexts that erase a customer from their own collections (ADR-0191 §4), in the order they do it. The tickets go first: one that was opened again stops the
 * erasure before anything else is gone. The contacts go last: until then, the others still find the person by them.
 */
export const ERASING_CONTEXTS = ['ticketing', 'escalations', 'satisfaction', 'knowledge', 'notifications', 'contacts'] as const;
export type ErasingContext = (typeof ERASING_CONTEXTS)[number];

/** Between the confirmation and the start: until then it may be cancelled. */
export const ERASURE_DELAY_MS = 24 * 60 * 60 * 1000;

/** What one erasure reaches, as it was found when it started: once a ticket has no contact, nothing would find it again. */
export interface ErasureReach extends PersonMarks {
  /** Their tickets and the copies of them, which lose every text. */
  readonly erased: readonly string[];
  /** The tickets of somebody else, which lose only what the person wrote, their addresses and the chosen `texts`. */
  readonly inCopy: readonly string[];
  /** What others wrote in `inCopy` and is erased too: the ids of the messages and, for a subject, of its ticket. */
  readonly texts: readonly string[];
}

export interface ErasureCounts {
  readonly tickets: number;
  readonly inCopy: number;
  readonly texts: number;
}

export const ERASURE_STEP_STATES = ['PENDING', 'DONE', 'FAILED'] as const;

/** What one context answered the last time it was asked. */
export interface ErasureStep {
  readonly context: ErasingContext;
  readonly state: (typeof ERASURE_STEP_STATES)[number];
  readonly at: Date | null;
  /** How many documents still held something of the person: 0 when it is done, `null` when it broke before it could look. */
  readonly remaining: number | null;
}

/** An erasure that was confirmed, and how far it got. */
export interface ErasureRun {
  readonly confirmedAt: Date;
  readonly confirmedBy: string;
  readonly startsAt: Date;
  readonly startedAt: Date | null;
  /** Every context is done and nothing of the person was found afterwards. */
  readonly finishedAt: Date | null;
  /** `null` until it starts, and once the request closes: which tickets were of one person is not kept. */
  readonly reach: ErasureReach | null;
  readonly counts: ErasureCounts | null;
  readonly steps: readonly ErasureStep[];
  /** What the officer chose for the issues of Linear when they confirmed. */
  readonly issues: IssueEnding;
  /** What is copied outside Tasuke Desk, known since it starts. */
  readonly external: readonly ExternalErasure[];
}

export const NOT_TRIED: readonly ErasureStep[] = Object.freeze(ERASING_CONTEXTS.map((context) => ({ context, state: 'PENDING' as const, at: null, remaining: null })));

export const countsOf = ({ erased, inCopy, texts }: ErasureReach): ErasureCounts => ({ tickets: erased.length, inCopy: inCopy.length, texts: texts.length });

const both = (known: readonly string[], found: readonly string[]): readonly string[] => [...new Set([...known, ...found])];

/** What was reached and what is found now. A ticket that was somebody else's and turned out to be a copy of theirs is erased whole. */
export function widened(known: ErasureReach, found: ErasureReach): ErasureReach {
  const erased = both(known.erased, found.erased);
  return {
    contactIds: both(known.contactIds, found.contactIds),
    addresses: both(known.addresses, found.addresses),
    erased,
    inCopy: both(known.inCopy, found.inCopy).filter((id) => !erased.includes(id)),
    texts: both(known.texts, found.texts),
  };
}

export const sameReach = (a: ErasureReach, b: ErasureReach): boolean =>
  (['contactIds', 'addresses', 'erased', 'inCopy', 'texts'] as const).every((part) => a[part].length === b[part].length && a[part].every((id, i) => id === b[part][i]));
