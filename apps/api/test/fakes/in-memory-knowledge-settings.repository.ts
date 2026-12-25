import { KnowledgeSettings } from '../../src/knowledge/domain/knowledge-settings.js';
import type { KnowledgeSettingsSnapshot } from '../../src/knowledge/domain/knowledge-settings.js';
import type { KnowledgeSettingsRepository } from '../../src/knowledge/domain/knowledge-settings.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version. */
export class InMemoryKnowledgeSettingsRepository implements KnowledgeSettingsRepository {
  private readonly rows = new TenantRows<KnowledgeSettingsSnapshot>();
  readonly outbox: DomainEvent[] = [];

  of(productId: string): Promise<KnowledgeSettings> {
    const id = canonicalUuid(productId) ?? productId;
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? KnowledgeSettings.initial(id) : KnowledgeSettings.fromSnapshot(row));
  }

  academyNames(productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(new Map(this.rows.values().flatMap(({ productId, academyName }) => (academyName === null || !productIds.includes(productId) ? [] : [[productId, academyName] as const]))));
  }

  showingCompanyProgress(productIds: readonly string[]): Promise<readonly string[]> {
    return Promise.resolve(this.rows.values().flatMap(({ productId, showsCompanyProgress }) => (showsCompanyProgress && productIds.includes(productId) ? [productId] : [])));
  }

  save(settings: KnowledgeSettings): Promise<Result<void, ConcurrencyError>> {
    const snapshot = settings.toSnapshot();
    if ((this.rows.get(snapshot.productId)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('KnowledgeSettings', snapshot.productId)));
    this.rows.set(snapshot.productId, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...settings.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}
