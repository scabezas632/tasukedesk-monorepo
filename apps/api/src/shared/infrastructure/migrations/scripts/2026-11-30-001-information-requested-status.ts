import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and values as they were when it was written, never imported from code that may change. */
const COLLECTION = 'status_catalogs';
const ROLE = 'INFORMATION_REQUESTED';
const CATEGORY = 'OPEN';
const NAME = 'Información solicitada';
const FALLBACK_NAME = 'Información solicitada (sistema)';

/** The part of a stored status catalog this migration reads and writes. */
interface StatusRow {
  id: Binary;
  name: string;
  category: string;
  archived: boolean;
  syncRole: string | null;
}
interface CatalogRow {
  _id: Binary;
  version: number;
  statuses: StatusRow[];
}

/** Names are compared as the catalog compares them: trimmed, in one Unicode form, without regard to letter case. */
const nameKey = (name: string): string => name.trim().normalize('NFC').toLowerCase();

/**
 * The name the new status takes: «Información solicitada», or «Información solicitada (sistema)» when an ACTIVE status already has that name (an archived name
 * is free, as for the catalog). Should that one be taken too, a number follows, so the status is always added with a name no active status has.
 */
function freeName(statuses: readonly StatusRow[]): string {
  const taken = new Set(statuses.filter((status) => !status.archived).map((status) => nameKey(status.name)));
  if (!taken.has(nameKey(NAME))) return NAME;
  if (!taken.has(nameKey(FALLBACK_NAME))) return FALLBACK_NAME;
  for (let n = 2; ; n += 1) {
    const candidate = `Información solicitada (sistema ${n})`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
}

/**
 * ADR-0125 §5: every product catalog gets a status «Información solicitada», category OPEN, holding the new sync role INFORMATION_REQUESTED (ADR-0125 §4),
 * appended at the end of its statuses, as the seed of a new product has it. A catalog without a holder of every sync role does not load, so this runs before the
 * new build reads any catalog (migrations run at boot, before the application starts). It writes the catalog with the conditional update an aggregate save uses
 * (same version, then the next), so an admin of the previous release saving the same catalog at the same time loses nothing: one of the two writes reads it again.
 *
 * Forward only, and nothing else: no event, no workflow version is published (a version of before has no edges from the new status; the system moves of
 * ADR-0125 §2 and §3 need none, and the next version an admin publishes can add them), and no ticket or past state is rewritten. Idempotent: a catalog that
 * already has a holder of the role is left alone, so a second run adds nothing.
 */
export const informationRequestedStatus: Migration = {
  id: '2026-11-30-001-information-requested-status',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const catalogs = db.collection<CatalogRow>(COLLECTION);
    const ids = new UuidV7IdGenerator();
    const lacking = { 'statuses.syncRole': { $ne: ROLE } };
    for await (const { _id } of catalogs.find(lacking, { projection: { _id: 1 } })) {
      for (;;) {
        const catalog = await catalogs.findOne({ _id, ...lacking });
        if (catalog === null) break; // given the role meanwhile
        const status: StatusRow = { id: toBinary(ids.next()), name: freeName(catalog.statuses), category: CATEGORY, archived: false, syncRole: ROLE };
        const { matchedCount } = await catalogs.updateOne({ _id, version: catalog.version, ...lacking }, { $push: { statuses: status }, $inc: { version: 1 } });
        if (matchedCount === 1) break;
      }
    }
  },
};
