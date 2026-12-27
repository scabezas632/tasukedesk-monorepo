import type { BulletinSnapshot } from '../../domain/bulletin.js';

/** What is over: told to the customers until it was closed, or a draft that nobody published and was discarded. One that was joined to another is in neither. */
export type PastBulletins = 'CLOSED' | 'DISCARDED';

/** What a list needs to name a bulletin: a draft of the monitoring has no title while nobody titled it, and may name no component yet. */
export interface BulletinLabel {
  readonly title: string;
  readonly components: number;
}

/**
 * The bulletins of the organization, newest first. Those of a list carry only the last of their `updates`: a long incident weighs no more than a short one. No reading of the
 * open ones leaves any out: it would tell the customers that nothing happens.
 */
export interface BulletinReader {
  /** Published and not closed. Of its updates, the last one. */
  open(): Promise<readonly BulletinSnapshot[]>;
  /** The open ones with every update, for the customers. */
  openInFull(): Promise<readonly BulletinSnapshot[]>;
  /** Neither published nor discarded: up to `MAX_BULLETIN_DRAFTS`, and `MAX_PREPARED_DRAFTS` more. */
  drafts(): Promise<readonly BulletinSnapshot[]>;
  /** With every update, for the customers. */
  closedSince(since: Date): Promise<readonly BulletinSnapshot[]>;
  /** Of their updates, the last one. `after`: the id of the last row of the page before. */
  pastPage(which: PastBulletins, page: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]>;
  countPast(which: PastBulletins): Promise<number>;
  /** How each of those bulletins is called, whatever its state. */
  labelsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, BulletinLabel>>;
}
