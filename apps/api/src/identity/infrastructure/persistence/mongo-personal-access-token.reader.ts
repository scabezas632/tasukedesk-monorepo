import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { PersonalAccessTokenListCriteria, PersonalAccessTokenReader, PersonalAccessTokenRow } from '../../application/ports/personal-access-token.reader.js';
import type { PersonalAccessTokenDoc } from './personal-access-token.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the tokens. */
export const PERSONAL_ACCESS_TOKEN_LIST_SORT = { _id: -1 } as const;

/**
 * What the store reads of a token: everything a person sees and NEVER the hash of the secret (golden rule 10: it is not even read, so no mapping mistake can hand
 * it over). The prefix is the non-secret handle that identifies the token.
 */
export const PERSONAL_ACCESS_TOKEN_LIST_PROJECTION = { agentId: 1, name: 1, prefix: 1, createdAt: 1, expiresAt: 1, lastUsedAt: 1, revokedAt: 1 } as const;

type Clause = Record<string, unknown>;

/** The query of a page, or `undefined` when nothing can match (an agent or a cursor that is not an id, which the BSON conversion would throw on). */
export function personalAccessTokenListFilter(criteria: PersonalAccessTokenListCriteria): Clause | undefined {
  const filter: Clause = {};
  if (criteria.agentId !== undefined) {
    const agentId = canonicalUuid(criteria.agentId);
    if (agentId === undefined) return undefined;
    filter['agentId'] = toBinary(agentId);
  }
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  return filter;
}

const rowOf = (doc: PersonalAccessTokenDoc): PersonalAccessTokenRow => ({
  id: fromBinary(doc._id),
  agentId: fromBinary(doc.agentId),
  name: doc.name,
  prefix: doc.prefix,
  createdAt: doc.createdAt,
  expiresAt: doc.expiresAt ?? null,
  lastUsedAt: doc.lastUsedAt ?? null, // a token that was never used has none
  revokedAt: doc.revokedAt ?? null,
});

export class MongoPersonalAccessTokenReader implements PersonalAccessTokenReader {
  constructor(private readonly tokens: TenantScopedCollection<PersonalAccessTokenDoc>) {}

  async page(criteria: PersonalAccessTokenListCriteria): Promise<readonly PersonalAccessTokenRow[]> {
    const filter = personalAccessTokenListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.tokens.driver.find(filter, { projection: PERSONAL_ACCESS_TOKEN_LIST_PROJECTION, sort: PERSONAL_ACCESS_TOKEN_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }
}
