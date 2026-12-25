import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { KnowledgeSettings } from './knowledge-settings.js';

/** The `knowledge_settings` collection (ADR-0170 §4), in the organization of the context. */
export interface KnowledgeSettingsRepository {
  /** Those of the product, or the initial ones while nobody changed them. */
  of(productId: string): Promise<KnowledgeSettings>;
  /** What each of these products calls its academy (ADR-0170 §8); one that did not name it is left out. */
  academyNames(productIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** In which of these products the companies see the progress of their people (ADR-0170 §10). */
  showingCompanyProgress(productIds: readonly string[]): Promise<readonly string[]>;
  /** Writes them with their events (ADR-0021), conditional on the version they were loaded with. */
  save(settings: KnowledgeSettings): Promise<Result<void, ConcurrencyError>>;
}
