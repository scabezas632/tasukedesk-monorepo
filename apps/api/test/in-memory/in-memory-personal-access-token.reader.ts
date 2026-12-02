import type { PersonalAccessTokenListCriteria, PersonalAccessTokenReader, PersonalAccessTokenRow } from '../../src/identity/application/ports/personal-access-token.reader.js';
import type { PersonalAccessTokenSnapshot } from '../../src/identity/domain/personal-access-token.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: PersonalAccessTokenSnapshot): PersonalAccessTokenRow => ({
  id: s.id,
  agentId: s.agentId,
  name: s.name,
  prefix: s.prefix,
  createdAt: s.createdAt,
  expiresAt: s.expiresAt,
  lastUsedAt: s.lastUsedAt,
  revokedAt: s.revokedAt, // the hash of the secret is not part of what is read
});

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryPersonalAccessTokenReader implements PersonalAccessTokenReader {
  constructor(private readonly source: { snapshots(): PersonalAccessTokenSnapshot[] }) {}

  page(criteria: PersonalAccessTokenListCriteria): Promise<readonly PersonalAccessTokenRow[]> {
    const agentId = criteria.agentId === undefined ? undefined : canonicalUuid(criteria.agentId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if ((criteria.agentId !== undefined && agentId === undefined) || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => agentId === undefined || s.agentId === agentId)
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }
}
