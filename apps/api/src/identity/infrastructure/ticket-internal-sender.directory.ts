import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { InternalSenderDirectory } from '../../ticketing/application/ports/internal-sender.directory.js';
import type { ActorRefAssembler } from '../application/actor-ref.assembler.js';
import type { AgentDoc } from './persistence/agent.schema.js';

/**
 * Implements the ticketing port `InternalSenderDirectory` (ADR-0048 §4): the ACTIVE agent of the organization whose address is the sender's, as the actor
 * its requests carry (the assembler adds its teams). Two agents with one address (the address is not unique) is ambiguous: nobody, so the e-mail stays a
 * customer's. The address only reaches the query, never a log line.
 */
export class TicketInternalSenderDirectory implements InternalSenderDirectory {
  constructor(
    private readonly agents: TenantScopedCollection<AgentDoc>,
    private readonly assembler: ActorRefAssembler,
  ) {}

  async activeAgentByEmail(address: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>> {
    const docs = await this.agents.find({ email: address.trim().toLowerCase(), active: true }, { projection: { _id: 1, tenantAdmin: 1, memberships: 1 }, limit: 2 });
    const [doc] = docs;
    if (doc === undefined || docs.length > 1) return None;
    return this.assembler.forActiveAccess(
      { agentId: fromBinary(doc._id), tenantAdmin: doc.tenantAdmin, memberships: doc.memberships.map((membership) => ({ productId: fromBinary(membership.productId), role: membership.role as ProductRole })) },
      this.agents.tenantId(),
    );
  }
}
