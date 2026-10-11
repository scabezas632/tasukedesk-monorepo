import type { Migration } from '../migration.js';

/** Marks every organization location as of the first release with migrations (the pilot): no change, like the directory's baseline. */
export const organizationBaseline: Migration = {
  id: '2026-10-11-002-organization-baseline',
  target: 'organization',
  up: () => Promise.resolve(),
};
