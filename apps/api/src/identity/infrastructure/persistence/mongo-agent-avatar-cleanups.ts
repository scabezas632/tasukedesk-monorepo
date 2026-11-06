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
    await this.rows.updateOne({ agentId: toBinary(key.agentId), version: key.version }, { $min: { notedAt: at } }, { upsert: true });
  }

  async due(before: Date, limit: number): Promise<AgentAvatarKey[]> {
    const tenantId = this.rows.tenantId();
    const docs = await this.rows.find({ notedAt: { $lt: before } }, { sort: { notedAt: 1 }, limit });
    return docs.map((doc) => ({ tenantId, agentId: fromBinary(doc.agentId), version: doc.version }));
  }

  async forget(key: AgentAvatarKey): Promise<void> {
    await this.rows.deleteOne({ agentId: toBinary(key.agentId), version: key.version });
  }

  async oldest(): Promise<Option<Date>> {
    const doc = await this.rows.findOne({}, { sort: { notedAt: 1 }, projection: { notedAt: 1 } });
    return doc === null ? None : Some(doc.notedAt);
  }
}
