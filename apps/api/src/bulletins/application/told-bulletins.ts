import { isShown } from '../domain/bulletin.js';
import type { BulletinSnapshot } from '../domain/bulletin.js';
import type { BulletinReader } from './ports/bulletin.reader.js';

/** The bulletins that their customers see by `now`: the open ones, and those that were closed in the time before that is asked for. */
export async function toldBulletins(reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>, { now, closedForMs }: { readonly now: Date; readonly closedForMs: number }): Promise<readonly BulletinSnapshot[]> {
  // One after the other: a bulletin closed between the two readings is in both, never in neither, and what counts is that it was closed.
  const open = await reader.openInFull();
  const closed = await reader.closedSince(new Date(now.getTime() - closedForMs));
  return [...open.filter((bulletin) => !closed.some((other) => other.id === bulletin.id)), ...closed].filter((bulletin) => isShown(bulletin, now));
}
