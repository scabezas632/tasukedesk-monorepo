import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AgentListCriteria, AgentReader, AgentRow } from '../../application/ports/agent.reader.js';
import type { AgentDoc } from './agent.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the agents. */
export const AGENT_LIST_SORT = { _id: -1 } as const;

/**
 * What the store reads of an agent: everything a tenant admin sees and nothing personal. The e-mail and the subject at a provider are not even read (golden
 * rule 7: they exist only to map Slack users and to authenticate); of an identity only the provider is.
 */
export const AGENT_LIST_PROJECTION = { displayName: 1, active: 1, tenantAdmin: 1, memberships: 1, knowledgeMemberships: 1, 'identities.provider': 1, avatar: 1 } as const;

type Clause = Record<string, unknown>;

/** Who holds a role in the product: any in Desk; in Dojo, one of its own or the PRODUCT_ADMIN of Desk, who administers both (ADR-0170 §9). Each side of the `$or` has its index, in the order of the list. */
const rolesIn = (productId: Binary, application: AgentListCriteria['application']): Clause =>
  application === 'KNOWLEDGE'
    ? { $or: [{ 'knowledgeMemberships.productId': productId }, { memberships: { $elemMatch: { productId, role: 'PRODUCT_ADMIN' } } }] }
    : { 'memberships.productId': productId };

/**
 * The query of a page, or `undefined` when nothing can match (a product or a cursor that is not an id, which the BSON conversion would throw on). A product asks for
 * the agents that hold a role in it (any role, in Desk unless the criteria name Dojo: ADR-0170 §9); the keyset is `_id` descending: the agents older than the cursor.
 */
export function agentListFilter(criteria: AgentListCriteria): Clause | undefined {
  const filter: Clause = {};
  if (criteria.productId !== undefined) {
    const productId = canonicalUuid(criteria.productId);
    if (productId === undefined) return undefined;
    Object.assign(filter, rolesIn(toBinary(productId), criteria.application));
  }
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  return filter;
}

const rowOf = (doc: AgentDoc): AgentRow => ({
  id: fromBinary(doc._id),
  displayName: doc.displayName,
  active: doc.active,
  tenantAdmin: doc.tenantAdmin,
  memberships: doc.memberships.map((m) => ({ productId: fromBinary(m.productId), role: m.role as ProductRole })),
  knowledgeMemberships: (doc.knowledgeMemberships ?? []).map((m) => ({ productId: fromBinary(m.productId), role: m.role as KnowledgeRole })), // absent before ADR-0170
  identities: (doc.identities ?? []).map((i) => ({ provider: i.provider })),
  // Absent on agents written before ADR-0102: no image.
  avatar: doc.avatar == null ? null : { version: doc.avatar.version, ...(doc.avatar.storageId == null ? {} : { storageId: doc.avatar.storageId }) },
});

export class MongoAgentReader implements AgentReader {
  constructor(private readonly agents: TenantScopedCollection<AgentDoc>) {}

  async page(criteria: AgentListCriteria): Promise<readonly AgentRow[]> {
    const filter = agentListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.agents.driver.find(filter, { projection: AGENT_LIST_PROJECTION, sort: AGENT_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async findById(id: string): Promise<Option<AgentRow>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.agents.driver.findOne({ _id: toBinary(canonical) }, { projection: AGENT_LIST_PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }
}
