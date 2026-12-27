import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { BulletinNotFoundError } from '../domain/bulletin.errors.js';
import type { Bulletin } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';

/** Any spelling of an id finds its bulletin; what is not an id never reaches the store. */
export async function findBulletin(bulletins: Pick<BulletinRepository, 'findById'>, bulletinId: string): Promise<Result<Bulletin, BulletinNotFoundError>> {
  const id = canonicalUuid(bulletinId);
  const found = id === undefined ? undefined : await bulletins.findById(id);
  return found === undefined || found.isNone() ? Err(new BulletinNotFoundError()) : Ok(found.unwrap());
}
