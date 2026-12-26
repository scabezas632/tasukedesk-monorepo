import type { BulletinSnapshot } from '../../domain/bulletin.js';

/** The most drafts, and the most open bulletins, a reading brings: far more than an organization has at once. */
export const MAX_BULLETINS_READ = 100;

/** The bulletins of the organization, newest first. */
export interface BulletinReader {
  /** Published and not closed. */
  open(): Promise<readonly BulletinSnapshot[]>;
  drafts(): Promise<readonly BulletinSnapshot[]>;
  closedSince(since: Date): Promise<readonly BulletinSnapshot[]>;
  /** `after`: the id of the last row of the page before. */
  closedPage(page: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]>;
  countClosed(): Promise<number>;
}
