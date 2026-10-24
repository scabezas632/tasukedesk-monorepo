import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketSearchEngine } from '../../application/ports/ticket-search.js';
import type { TicketSearchEngineSetting, TicketSearchSettings } from '../../application/ports/ticket-search-settings.js';
import type { TicketSearchSettingDoc } from './ticket-search-settings.schema.js';

/** `TicketSearchSettings` behind the tenant chokepoint: an upsert of the organization's one document, the last choice winning. */
export class MongoTicketSearchSettings implements TicketSearchSettings {
  constructor(private readonly settings: TenantScopedCollection<TicketSearchSettingDoc>) {}

  async engine(): Promise<TicketSearchEngineSetting | undefined> {
    const doc = await this.settings.findOne({});
    return doc === null ? undefined : { engine: doc.engine, updatedAt: doc.updatedAt, updatedBy: fromBinary(doc.updatedBy) };
  }

  async chooseEngine(engine: TicketSearchEngine, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { engine, updatedAt: at, updatedBy: toBinary(agentId) } }, { upsert: true });
  }
}
