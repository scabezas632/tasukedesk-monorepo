import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { isDuplicateKeyOn } from '../../persistence/mongo-errors.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and values as they were when it was written, never imported from code that may change. */
const COLLECTION = 'status_catalogs';
const ROLE = 'INFORMATION_REQUESTED';
const CATEGORY = 'OPEN';
const NAME = 'Información solicitada';
const FALLBACK_NAME = 'Información solicitada (sistema)';
const TASKS = 'scheduled_tasks';
const ROLLOUT_TASK = 'products.finish-information-requested-rollout';
/** See `FINISH_INFORMATION_REQUESTED_ROLLOUT_DELAY_MS`: frozen here with the migration. */
const ROLLOUT_DELAY_MS = 3_600_000;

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
  tenantId: Binary;
  version: number;
  statuses: StatusRow[];
}

/** A tenant id as the directory stores it (BSON UUID, ADR-0018); any other value is not one this migration can schedule for. */
const isUuidBinary = (value: unknown): value is Binary => typeof value === 'object' && value !== null && (value as { _bsontype?: unknown })._bsontype === 'Binary' && (value as { sub_type?: unknown }).sub_type === 4;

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
 *
 * A process of the previous release still draining during the rolling update can create a product meanwhile, and seeds its catalog without the role. Each
 * organization of the location therefore gets the post-rollout step (`FinishInformationRequestedRollout`) an hour later: it adds the status, the same way, to
 * every catalog of the organization that still lacks it.
 */
export const informationRequestedStatus: Migration = {
  id: '2026-11-30-001-information-requested-status',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext): Promise<void> {
    const catalogs = db.collection<CatalogRow>(COLLECTION);
    const ids = new UuidV7IdGenerator();
    const tenants = new Map<string, Binary>();
    for (const tenantId of context?.tenantIds ?? []) if (isUuidBinary(tenantId)) tenants.set(Buffer.from(tenantId.buffer).toString('hex'), tenantId);
    for await (const { tenantId } of catalogs.find({}, { projection: { tenantId: 1 } })) if (isUuidBinary(tenantId)) tenants.set(Buffer.from(tenantId.buffer).toString('hex'), tenantId);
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
    for (const tenantId of tenants.values()) await scheduleRollout(db, tenantId, ids);
  },
};

/**
 * The post-rollout step of one organization (`products.finish-information-requested-rollout`, empty payload), due an hour from now, as the scheduler writes a
 * task: an upsert on its dedupe key, which an active task holds, never adds a second one, and a concurrent insert of the same task counts as scheduled.
 */
async function scheduleRollout(db: MigrationDb, tenantId: Binary, ids: UuidV7IdGenerator): Promise<void> {
  const now = new Date();
  const task = { _id: toBinary(ids.next()), type: ROLLOUT_TASK, payload: {}, runAt: new Date(now.getTime() + ROLLOUT_DELAY_MS), status: 'PENDING', attempts: 0, claimedBy: null, leaseUntil: null, lastError: null, createdAt: now, finishedAt: null };
  try {
    await db.collection(TASKS).updateOne({ tenantId, dedupeKey: ROLLOUT_TASK }, { $setOnInsert: task }, { upsert: true });
  } catch (error) {
    // The scheduler's partial unique index: a concurrent insert of the same step. A duplicate on any other index is a fault.
    if (!isDuplicateKeyOn(error, 'tenantId', 'dedupeKey')) throw error;
  }
}
