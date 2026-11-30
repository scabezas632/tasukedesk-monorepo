import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { IdGenerator } from '../../../shared/kernel/id-generator.js';
import type { InformationRequestedBackfill } from '../../application/ports/information-requested-backfill.js';
import type { StatusCatalogDoc } from './status-catalog.schema.js';

const ROLE = 'INFORMATION_REQUESTED';
const NAME = 'Información solicitada';
const FALLBACK_NAME = 'Información solicitada (sistema)';

/** Names are compared as the catalog compares them: trimmed, in one Unicode form, without regard to letter case. */
const nameKey = (name: string): string => name.trim().normalize('NFC').toLowerCase();

/** «Información solicitada», else «Información solicitada (sistema)», else a numbered one: never a name an ACTIVE status has (migration 2026-11-30-001). */
function freeName(statuses: StatusCatalogDoc['statuses']): string {
  const taken = new Set(statuses.filter((status) => !status.archived).map((status) => nameKey(status.name)));
  if (!taken.has(nameKey(NAME))) return NAME;
  if (!taken.has(nameKey(FALLBACK_NAME))) return FALLBACK_NAME;
  for (let n = 2; ; n += 1) {
    const candidate = `Información solicitada (sistema ${n})`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
}

/**
 * The INFORMATION_REQUESTED backfill over `status_catalogs`, behind the tenant chokepoint: each catalog lacking a holder of the role gets the status appended,
 * with the conditional update an aggregate save uses (same version, then the next), so an admin saving the same catalog meanwhile loses nothing. No event and no
 * workflow version, as for the migration.
 */
export class MongoInformationRequestedBackfill implements InformationRequestedBackfill {
  constructor(
    private readonly catalogs: TenantScopedCollection<StatusCatalogDoc>,
    private readonly ids: IdGenerator,
  ) {}

  async addToCatalogsLackingIt(): Promise<number> {
    const lacking = { 'statuses.syncRole': { $ne: ROLE } };
    let added = 0;
    for (const { _id } of await this.catalogs.find(lacking, { projection: { _id: 1 } })) {
      for (;;) {
        const catalog = await this.catalogs.findOne({ _id, ...lacking }, { readPreference: 'primary' });
        if (catalog === null) break; // given the role meanwhile
        const status = { id: toBinary(this.ids.next()), name: freeName(catalog.statuses), category: 'OPEN', archived: false, syncRole: ROLE };
        const { matchedCount } = await this.catalogs.updateOne({ _id, version: catalog.version, ...lacking }, { $push: { statuses: status }, $inc: { version: 1 } });
        if (matchedCount === 1) {
          added += 1;
          break;
        }
      }
    }
    return added;
  }
}
