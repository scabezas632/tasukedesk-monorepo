import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../registry.js';
import { MigrationRegistryError, orderedMigrations, pendingMigrations, unknownAppliedIds } from '../migration.js';
import type { Migration, MigrationTarget } from '../migration.js';

const noop = (): Promise<void> => Promise.resolve();
const migration = (id: string, target: MigrationTarget = 'organization'): Migration => ({ id, target, up: noop });

describe('orderedMigrations', () => {
  it('orders the registry by id, whatever order the modules were listed in', () => {
    const ordered = orderedMigrations([migration('2026-10-12-001-b'), migration('2026-10-11-002-a'), migration('2026-10-11-001-c', 'directory')]);
    expect(ordered.map((m) => m.id)).toEqual(['2026-10-11-001-c', '2026-10-11-002-a', '2026-10-12-001-b']);
  });

  it.each([
    ['no date', 'baseline'],
    ['a short month', '2026-1-11-001-x'],
    ['no sequence', '2026-10-11-x'],
    ['upper case', '2026-10-11-001-Baseline'],
    ['a trailing dash', '2026-10-11-001-x-'],
    ['spaces', '2026-10-11-001 x'],
  ])('refuses an id with %s: ids are sortable `YYYY-MM-DD-NNN-description`', (_, id) => {
    expect(() => orderedMigrations([migration(id)])).toThrow(MigrationRegistryError);
  });

  it('refuses two migrations with the same id, even for different targets', () => {
    expect(() => orderedMigrations([migration('2026-10-11-001-a'), migration('2026-10-11-001-a', 'directory')])).toThrow(/2026-10-11-001-a/);
  });

  it('refuses a target that is neither the directory nor an organization location', () => {
    expect(() => orderedMigrations([migration('2026-10-11-001-a', 'tenant' as MigrationTarget)])).toThrow(MigrationRegistryError);
  });
});

describe('pendingMigrations', () => {
  const registry = orderedMigrations([
    migration('2026-10-11-001-dir', 'directory'),
    migration('2026-10-11-002-org'),
    migration('2026-10-12-001-org'),
    migration('2026-10-12-002-dir', 'directory'),
  ]);

  it('answers the migrations of one target that are not recorded yet, in id order', () => {
    expect(pendingMigrations(registry, 'organization', new Set(['2026-10-11-002-org'])).map((m) => m.id)).toEqual(['2026-10-12-001-org']);
    expect(pendingMigrations(registry, 'directory', new Set()).map((m) => m.id)).toEqual(['2026-10-11-001-dir', '2026-10-12-002-dir']);
  });

  it('applies a pending migration older than the newest recorded one (a late merge): ids order the work, not a high-water mark', () => {
    expect(pendingMigrations(registry, 'organization', new Set(['2026-10-12-001-org'])).map((m) => m.id)).toEqual(['2026-10-11-002-org']);
  });
});

describe('unknownAppliedIds', () => {
  const registry = orderedMigrations([migration('2026-10-11-001-dir', 'directory'), migration('2026-10-11-002-org')]);

  it('answers the recorded ids this build does not know for the target: a newer version migrated this database (downgrade)', () => {
    expect(unknownAppliedIds(registry, 'organization', ['2026-10-11-002-org', '2026-11-01-001-newer'])).toEqual(['2026-11-01-001-newer']);
  });

  it('counts an id of the other target as unknown: it was never meant for this database', () => {
    expect(unknownAppliedIds(registry, 'organization', ['2026-10-11-001-dir'])).toEqual(['2026-10-11-001-dir']);
  });

  it('answers nothing when every recorded id is known', () => {
    expect(unknownAppliedIds(registry, 'directory', ['2026-10-11-001-dir'])).toEqual([]);
  });
});

describe('the shipped registry', () => {
  it('is valid: sortable unique ids, known targets', () => {
    expect(() => orderedMigrations(MIGRATIONS)).not.toThrow();
  });

  it('lists every script under scripts/: one left out would never run, and nothing else would say so', () => {
    const scripts = readdirSync(new URL('../scripts/', import.meta.url)).filter((file) => file.endsWith('.ts')).map((file) => file.replace(/\.ts$/, ''));
    expect(MIGRATIONS.map((m) => m.id).sort()).toEqual(scripts.sort());
  });

  it('marks both kinds of database with a baseline, so a later downgrade is detected from the first release on', () => {
    const baselines = MIGRATIONS.filter((m) => m.id.endsWith('-baseline'));
    expect(baselines.map((m) => m.target).sort()).toEqual(['directory', 'organization']);
    expect(orderedMigrations(MIGRATIONS).slice(0, 2)).toEqual(orderedMigrations(baselines)); // the first ones of each database
  });
});
