import { orderedMigrations, pendingMigrations, unknownAppliedIds } from '../../shared/infrastructure/migrations/migration.js';
import type { Migration } from '../../shared/infrastructure/migrations/migration.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { RecordedMigrations } from '../doctor-ports.js';

/**
 * The migration runner's own rules (`pendingMigrations`, `unknownAppliedIds`) on what each location recorded: pending ones are listed, never applied (that is the
 * `migrate` role's job), and ids of a newer version fail as they fail the boot, unless `MIGRATIONS_ALLOW_DOWNGRADE` lets the API start anyway.
 */
export function checkMigrations(records: readonly RecordedMigrations[], options: { readonly migrations: readonly Migration[]; readonly allowDowngrade: boolean }): DoctorFinding[] {
  const ordered = orderedMigrations(options.migrations);
  const pending = records.flatMap((record) => pendingMigrations(ordered, record.target, new Set(record.ids)).map((migration) => `${record.location}: ${migration.id}`));
  const unknown = records.flatMap((record) => unknownAppliedIds(ordered, record.target, record.ids).map((id) => `${record.location}: ${id}`));
  const findings: DoctorFinding[] = [];
  if (unknown.length > 0) findings.push(finding('migrations', options.allowDowngrade ? DoctorStatus.WARN : DoctorStatus.FAIL, 'MIGRATIONS_FROM_NEWER_VERSION', { unknown }));
  if (pending.length > 0) findings.push(finding('migrations', DoctorStatus.WARN, 'MIGRATIONS_PENDING', { pending: pending.length, migrations: pending }));
  if (findings.length > 0) return findings;
  return [finding('migrations', DoctorStatus.OK, 'MIGRATIONS_UP_TO_DATE', { applied: records.reduce((sum, record) => sum + record.ids.length, 0) })];
}
