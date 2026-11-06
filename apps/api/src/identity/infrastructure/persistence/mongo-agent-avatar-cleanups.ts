import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AgentAvatarCleanups, AgentAvatarKey } from '../../application/ports/agent-avatars.js';
import type { AgentAvatarCleanupDoc } from './agent-avatar-cleanup.schema.js';

/**
 * `AgentAvatarCleanups` over `agent_avatar_cleanups`, through the tenant chokepoint: the key's tenant is the tenant of the context (the caller works in it). Its
 * callers note outside any unit of work, so a row outlives the transaction that rolled back the version it names.
 */
export class MongoAgentAvatarCleanups implements AgentAvatarCleanups {
  constructor(private readonly rows: TenantScopedCollection<AgentAvatarCleanupDoc>) {}

  async note(key: AgentAvatarKey, at: Date): Promise<void> {
    await this.rows.updateOne(filterOf(key), { $min: { notedAt: at } }, { upsert: true });
  }

  async due(before: Date, limit: number): Promise<AgentAvatarKey[]> {
    const tenantId = this.rows.tenantId();
    const docs = await this.rows.find({ notedAt: { $lt: before } }, { sort: { notedAt: 1 }, limit });
    return docs.map((doc) => ({ tenantId, agentId: fromBinary(doc.agentId), version: doc.version, ...(doc.storageId == null ? {} : { storageId: doc.storageId }) }));
  }

  async forget(key: AgentAvatarKey): Promise<void> {
    await this.rows.deleteOne(filterOf(key));
  }

  async oldest(): Promise<Option<Date>> {
    const doc = await this.rows.findOne({}, { sort: { notedAt: 1 }, projection: { notedAt: 1 } });
    return doc === null ? None : Some(doc.notedAt);
  }
}

/** A key without a storage id matches the row without one (`null` matches a missing field). */
const filterOf = (key: AgentAvatarKey): Record<string, unknown> => ({ agentId: toBinary(key.agentId), version: key.version, storageId: key.storageId ?? null });
