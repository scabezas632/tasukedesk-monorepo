import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TeamListCriteria, TeamReader, TeamRow } from '../../application/ports/team.reader.js';
import { HELP_DESK_LEVEL } from '../../domain/team.js';
import type { TeamDoc } from './team.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the teams. */
export const TEAM_LIST_SORT = { _id: -1 } as const;

/** What the store reads of a team: what a PRODUCT_ADMIN sees. The version and the like are not read. */
export const TEAM_LIST_PROJECTION = { productId: 1, name: 1, level: 1, members: 1 } as const;

type Clause = Record<string, unknown>;

/**
 * The query of a page, or `undefined` when nothing can match (a product or a cursor that is not an id, which the BSON conversion would throw on). The product comes first
 * and the keyset (`_id` descending: the teams older than the cursor) second, which is the order of the index `{ productId, _id: -1 }`.
 */
export function teamListFilter(criteria: TeamListCriteria): Clause | undefined {
  const productId = canonicalUuid(criteria.productId);
  if (productId === undefined) return undefined;
  const filter: Clause = { productId: toBinary(productId) };
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  return filter;
}

const rowOf = (doc: TeamDoc): TeamRow => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  name: doc.name,
  level: doc.level,
  helpDesk: doc.level === HELP_DESK_LEVEL,
  memberIds: doc.members.map((member) => fromBinary(member)),
});

export class MongoTeamReader implements TeamReader {
  constructor(private readonly teams: TenantScopedCollection<TeamDoc>) {}

  async page(criteria: TeamListCriteria): Promise<readonly TeamRow[]> {
    const filter = teamListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.teams.driver.find(filter, { projection: TEAM_LIST_PROJECTION, sort: TEAM_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async findById(id: string): Promise<Option<TeamRow>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.teams.driver.findOne({ _id: toBinary(canonical) }, { projection: TEAM_LIST_PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }
}
