import { NOBODY_MARKED } from './erasure-plan.js';
import type { PersonMarks } from './erasure-plan.js';

/** The ones the page of the file is written in. */
export const FILE_LANGUAGES = ['es', 'en'] as const;
export type FileLanguage = (typeof FILE_LANGUAGES)[number];

/** `DELETED`: its seven days are over, or its request closed. What stays is the proof that it existed. */
export const DATA_FILE_STATES = ['PREPARING', 'READY', 'FAILED', 'DELETED'] as const;

/** ADR-0191 §3: how long it may be downloaded. */
export const FILE_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** How many times one may be begun. More than the tries of its task: a shutdown gives the task back without spending one. */
export const MAX_FILE_ATTEMPTS = 10;
/** In characters. */
export const MAX_EXTRACT = 20_000;

/** What the file carries. `withheld`: the internal texts it leaves out. */
export interface DataFileCounts {
  readonly tickets: number;
  readonly messages: number;
  readonly files: number;
  readonly withheld: number;
}

export interface DataFile {
  /** Another one each time it is asked for. */
  readonly id: string;
  readonly language: FileLanguage;
  readonly state: (typeof DATA_FILE_STATES)[number];
  readonly askedAt: Date;
  readonly askedBy: string;
  /** When it was ready, or failed; `null` until then. */
  readonly endedAt: Date | null;
  /** `null` until it is ready. */
  readonly expiresAt: Date | null;
  /** In bytes. */
  readonly size: number | null;
  readonly counts: DataFileCounts | null;
  readonly downloads: number;
  /** How many times somebody began to write it: each one has a content of its own in the store, numbered from 1. */
  readonly attempts: number;
  /** Which of those contents may be downloaded; `null` until it is ready. */
  readonly attempt: number | null;
}

/** ADR-0191 §3: what somebody who asks to see their data, or to take them away, is given. */
export interface Disclosure extends PersonMarks {
  /** What the officer tells of the internal texts, which never go by themselves (golden rule 2). */
  readonly extract: string;
  readonly file: DataFile | null;
}

export const NOTHING_DISCLOSED: Disclosure = Object.freeze({ contactIds: NOBODY_MARKED.contactIds, addresses: NOBODY_MARKED.addresses, extract: '', file: null });

/** The id of the file whose content the store may have, or `null` when nothing of it has to be there. */
export const storedFileOf = (disclosure: Disclosure | null): string | null => {
  const file = disclosure?.file ?? null;
  return file === null || file.state === 'DELETED' ? null : file.id;
};
