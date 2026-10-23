import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ImportAgentDirectory, ImportedAgentMatch } from '../../ticketing/application/ports/import-agent.directory.js';
import type { AgentDoc } from './persistence/agent.schema.js';

/** More than this many agents with one address is ambiguous whatever their state: a handful at most is ever read. */
const MAX_READ = 5;

/**
 * Implements the ticketing port `ImportAgentDirectory` (ADR-0078 §4): the agent of the organization with the address a source help desk gave, active or
 * deactivated (a deactivated agent still authored what it wrote). The address is not unique: when a deactivated agent had it before an active one, the active
 * one is the match; any other tie is ambiguous and matches nobody. The address only reaches the query (stored lowercased), never a log line.
 */
export class IdentityImportAgentDirectory implements ImportAgentDirectory {
  constructor(private readonly agents: TenantScopedCollection<AgentDoc>) {}

  async findByEmail(email: string): Promise<Option<ImportedAgentMatch>> {
    const address = email.trim().toLowerCase();
    if (address === '') return None;
    const docs = await this.agents.find({ email: address }, { projection: { _id: 1, active: 1 }, limit: MAX_READ });
    const active = docs.filter((doc) => doc.active);
    const [match] = docs.length === 1 ? docs : active;
    if (match === undefined || (docs.length > 1 && active.length !== 1)) return None;
    return Some({ agentId: fromBinary(match._id), active: match.active });
  }
}
