import { nameWords } from '../../src/identity/application/agent-search.js';
import type { AgentListCriteria, AgentReader, AgentRow } from '../../src/identity/application/ports/agent.reader.js';
import type { AgentSnapshot } from '../../src/identity/domain/agent.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: AgentSnapshot): AgentRow => ({
  id: s.id,
  displayName: s.displayName,
  active: s.active,
  tenantAdmin: s.tenantAdmin,
  bulletinPublisher: s.bulletinPublisher,
  privacyOfficer: s.privacyOfficer,
  memberships: s.memberships.map((m) => ({ productId: m.productId, role: m.role })),
  knowledgeMemberships: s.knowledgeMemberships.map((m) => ({ productId: m.productId, role: m.role })),
  identities: s.identities.map((i) => ({ provider: i.provider })), // the subject and the e-mail are not part of what is read
  avatar: s.avatar === null ? null : { ...s.avatar },
});

/** The roles that count for the application: in Dojo, its own and the PRODUCT_ADMIN of Desk (ADR-0170 §9). */
const rolesIn = (s: AgentSnapshot, application: AgentListCriteria['application']): ReadonlyArray<{ readonly productId: string }> =>
  application === 'KNOWLEDGE' ? [...s.knowledgeMemberships, ...s.memberships.filter((m) => m.role === 'PRODUCT_ADMIN')] : s.memberships;

const holds = (s: AgentSnapshot, { application, productId }: NonNullable<AgentListCriteria['holding']>): boolean => {
  if (application === 'BULLETINS') return productId === undefined && (s.bulletinPublisher || s.tenantAdmin); // ADR-0173 §9: no product
  const canonical = productId === undefined ? undefined : canonicalUuid(productId);
  if (productId !== undefined && canonical === undefined) return false;
  const applications = application === undefined ? (['DESK', 'KNOWLEDGE'] as const) : ([application] as const);
  return applications.some((one) => rolesIn(s, one).some((m) => canonical === undefined || m.productId === canonical));
};

const named = (s: AgentSnapshot, words: readonly string[]): boolean => {
  const name = nameWords(s.displayName);
  return words.length > 0 && words.every((word) => name.some((part) => part.startsWith(word)));
};

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryAgentReader implements AgentReader {
  constructor(private readonly source: { snapshots(): AgentSnapshot[] }) {}

  page(criteria: AgentListCriteria): Promise<readonly AgentRow[]> {
    const productId = criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if ((criteria.productId !== undefined && productId === undefined) || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => productId === undefined || rolesIn(s, criteria.application).some((m) => m.productId === productId))
      .filter((s) => criteria.holding === undefined || holds(s, criteria.holding))
      .filter((s) => criteria.privacyOfficer !== true || s.privacyOfficer)
      .filter((s) => criteria.words === undefined || named(s, criteria.words))
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  findById(id: string): Promise<Option<AgentRow>> {
    const canonical = canonicalUuid(id);
    const found = canonical === undefined ? undefined : this.source.snapshots().find((s) => s.id === canonical);
    return Promise.resolve(found === undefined ? None : Some(rowOf(found)));
  }
}
