/**
 * ADR-0125 §5, after the rolling update: adds the status holding the INFORMATION_REQUESTED sync role to every status catalog of the organization of the work
 * in progress that lacks it, as migration 2026-11-30-001 did (appended, category OPEN, «Información solicitada» or a free variant of it). Such a catalog does not
 * satisfy the invariants of `StatusCatalog`, so this works below the aggregate. Idempotent; the number of catalogs it gave the status.
 */
export interface InformationRequestedBackfill {
  addToCatalogsLackingIt(): Promise<number>;
}
