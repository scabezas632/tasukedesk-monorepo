import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Bulletin } from './bulletin.js';

export interface BulletinRepository {
  findById(id: string): Promise<Option<Bulletin>>;
  save(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>>;
  /** Those a person wrote, or those that the monitoring prepared (ADR-0173 §6): neither takes the place of the others. */
  countDrafts(by: 'PEOPLE' | 'MONITORING'): Promise<number>;
  /** Whether any bulletin names the component: a draft, a closed or a discarded one too. */
  names(componentId: string): Promise<boolean>;
}
