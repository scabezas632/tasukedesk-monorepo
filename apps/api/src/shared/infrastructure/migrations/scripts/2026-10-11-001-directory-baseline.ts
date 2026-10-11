import type { Migration } from '../migration.js';

/**
 * Marks the directory database as of the first release with migrations (the pilot): no change. From here on, a version that does not know a recorded id
 * refuses to start (a downgrade, docs/14).
 */
export const directoryBaseline: Migration = {
  id: '2026-10-11-001-directory-baseline',
  target: 'directory',
  up: () => Promise.resolve(),
};
