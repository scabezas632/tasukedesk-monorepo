import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Bulletin } from './bulletin.js';

export interface BulletinRepository {
  findById(id: string): Promise<Option<Bulletin>>;
  save(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>>;
  /** Deletes a draft in the version it was read. */
  discard(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>>;
  countDrafts(): Promise<number>;
  /** Whether any bulletin, a draft or a closed one too, names the component. */
  names(componentId: string): Promise<boolean>;
}
