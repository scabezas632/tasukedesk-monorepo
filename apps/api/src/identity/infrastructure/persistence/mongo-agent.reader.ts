import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { withoutMarks } from '../../application/agent-search.js';
import type { AgentListCriteria, AgentReader, AgentRow } from '../../application/ports/agent.reader.js';
import type { AgentDoc } from './agent.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the agents. */
export const AGENT_LIST_SORT = { _id: -1 } as const;

/**
 * What the store reads of an agent: everything a tenant admin sees and nothing personal. The e-mail and the subject at a provider are not even read (golden
 * rule 7: they exist only to map Slack users and to authenticate); of an identity only the provider is.
 */
export const AGENT_LIST_PROJECTION = { displayName: 1, active: 1, tenantAdmin: 1, bulletinPublisher: 1, privacyOfficer: 1, memberships: 1, knowledgeMemberships: 1, 'identities.provider': 1, avatar: 1 } as const;

type Clause = Record<string, unknown>;

/** Who holds a role in the product: any in Desk; in Dojo, one of its own or the PRODUCT_ADMIN of Desk, who administers both (ADR-0170 §9). Each side of the `$or` has its index, in the order of the list. */
const rolesIn = (productId: Binary, application: AgentListCriteria['application']): Clause =>
  application === 'KNOWLEDGE'
    ? { $or: [{ 'knowledgeMemberships.productId': productId }, { memberships: { $elemMatch: { productId, role: 'PRODUCT_ADMIN' } } }] }
    : { 'memberships.productId': productId };

type Holding = NonNullable<AgentListCriteria['holding']>;

/** A search's filter by role: any product or any application when that part is not given. `undefined` when the product is not an id. */
const holdingOf = ({ application, productId }: Holding): Clause | undefined => {
  // ADR-0173 §9: Shirase has no product; an administrator of the organization counts, as in the other applications' administrators.
  if (application === 'BULLETINS') return productId === undefined ? { $or: [{ bulletinPublisher: true }, { tenantAdmin: true }] } : undefined;
  if (productId !== undefined) {
    const canonical = canonicalUuid(productId);
    if (canonical === undefined) return undefined;
    const binary = toBinary(canonical);
    return application === undefined ? { $or: [{ 'memberships.productId': binary }, { 'knowledgeMemberships.productId': binary }] } : rolesIn(binary, application);
  }
  if (application === 'DESK') return { 'memberships.0': { $exists: true } };
  return { $or: [{ 'knowledgeMemberships.0': { $exists: true } }, { 'memberships.role': 'PRODUCT_ADMIN' }] };
};

/**
 * What a name may carry for each plain letter (`a`: á, ä, â...; `か`: が), in any script, so that a word typed without accents finds the accented name. A capital is here only
 * when ignoring the case does not reach it (İ): the store takes no expression over 16 KB, and the longest word of a search has to fit.
 */
const VARIANTS = new Map<string, Set<string>>();
for (let code = 0x30; code <= 0xffff; code += 1) {
  const char = String.fromCodePoint(code);
  const plain = withoutMarks(char);
  if (plain === char || plain.length !== 1 || !/\p{L}/u.test(plain)) continue;
  const small = char.toLowerCase();
  const variant = small.length === 1 ? small : char;
  if (variant !== plain) VARIANTS.set(plain, (VARIANTS.get(plain) ?? new Set()).add(variant));
}
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

/** The word at the beginning of a word of the name. `\p{M}` covers a name stored with its accents apart. */
const beginsAWord = (word: string): Clause => ({
  displayName: {
    $regex: `(?<![\\p{L}\\p{N}\\p{M}])${[...word].map((char) => `[${escaped(char)}${[...(VARIANTS.get(char) ?? [])].join('')}]\\p{M}*`).join('')}`,
    $options: 'i',
  },
});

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
  const narrowing: Clause[] = [];
  if (criteria.holding !== undefined) {
    const holding = holdingOf(criteria.holding);
    if (holding === undefined) return undefined;
    narrowing.push(holding);
  }
  if (criteria.privacyOfficer === true) narrowing.push({ privacyOfficer: true });
  if (criteria.words !== undefined) {
    if (criteria.words.length === 0) return undefined;
    narrowing.push(...criteria.words.map(beginsAWord));
  }
  if (narrowing.length > 0) filter['$and'] = narrowing;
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
  bulletinPublisher: doc.bulletinPublisher === true, // absent before ADR-0173
  privacyOfficer: doc.privacyOfficer === true, // absent before ADR-0191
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
