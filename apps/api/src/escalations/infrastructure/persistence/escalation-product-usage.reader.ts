import type { ProductEscalationUsageReader } from '../../../products/application/ports/product-escalation-usage.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { EscalationDoc } from './escalation.schema.js';

/**
 * Implements the products port `ProductEscalationUsageReader` (ADR-0115 §3): how many escalations of the tenant of the context relate a product, in any state: of
 * one of its tickets (`productId`), or with one of its teams in any leg, current or past (`legs.teamId`, which includes the current `teamId`). Each side of the `$or`
 * is served by an index (`{ tenantId, productId, state, _id }` and `{ tenantId, legs.teamId }`); the ids of at most `limit` documents.
 */
export class EscalationProductUsageReader implements ProductEscalationUsageReader {
  constructor(private readonly escalations: TenantScopedCollection<EscalationDoc>) {}

  async countRelating(productId: string, teamIds: readonly string[], limit: number): Promise<number> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return 0;
    const teams = teamIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined).map((id) => toBinary(id));
    const filter = teams.length === 0 ? { productId: toBinary(product) } : { $or: [{ productId: toBinary(product) }, { 'legs.teamId': { $in: teams } }] };
    return (await this.escalations.find(filter, { projection: { _id: 1 }, limit })).length;
  }
}
