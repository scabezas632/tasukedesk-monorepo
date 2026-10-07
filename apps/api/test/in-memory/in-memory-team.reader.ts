import type { TeamListCriteria, TeamReader, TeamRow } from '../../src/products/application/ports/team.reader.js';
import { HELP_DESK_LEVEL } from '../../src/products/domain/team.js';
import type { TeamSnapshot } from '../../src/products/domain/team.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: TeamSnapshot): TeamRow => ({ id: s.id, productId: s.productId, name: s.name, level: s.level, helpDesk: s.level === HELP_DESK_LEVEL, memberIds: [...s.members] });

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryTeamReader implements TeamReader {
  constructor(private readonly source: { snapshots(): TeamSnapshot[] }) {}

  page(criteria: TeamListCriteria): Promise<readonly TeamRow[]> {
    const productId = canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (productId === undefined || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => s.productId === productId)
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  findById(id: string): Promise<Option<TeamRow>> {
    const canonical = canonicalUuid(id);
    const found = canonical === undefined ? undefined : this.source.snapshots().find((s) => s.id === canonical);
    return Promise.resolve(found === undefined ? None : Some(rowOf(found)));
  }
}
