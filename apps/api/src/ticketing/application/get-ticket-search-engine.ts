import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { worstSearchIndexStatus } from './ports/search-index-catalog.js';
import type { SearchIndexCatalog, SearchIndexDefinition, SearchIndexStatus } from './ports/search-index-catalog.js';
import type { TicketSearchEngine } from './ports/ticket-search.js';
import type { TicketSearchSettings } from './ports/ticket-search-settings.js';

/**
 * What the panel shows of the organization's search engine (ADR-0082 §2): the engine chosen (`text` while it never chose) and whether Atlas Search can serve
 * it where the organization's tickets live: `available` (the store has it) and the status of its indexes, the worst of the tickets' and the messages' (ADR-0082
 * §6 phase B: Atlas answers only when both are ready; `building` shows «preparando el índice»).
 * Never who chose it: the audit trail keeps that.
 */
export interface TicketSearchEngineView {
  readonly engine: TicketSearchEngine;
  /**
   * `unknown` only in the answer to a kept change whose catalog could not be read right after (`ChooseTicketSearchEngine`). `available` is `null` then when it is not known
   * either: never `false`, which the panel shows as «this store has no Atlas Search» and disables the option (T6/T7 review).
   */
  readonly atlas: { readonly available: boolean | null; readonly status: SearchIndexStatus | 'unknown' };
}

/** The engine kept for the organization, the text indexes when it never chose. */
export async function engineOf(settings: TicketSearchSettings): Promise<TicketSearchEngine> {
  return (await settings.engine())?.engine ?? 'text';
}

/** The view of `engine`, asking the store whether it has Atlas Search and, only when it does, where the worst of `indexes` stands. */
export async function viewOf(engine: TicketSearchEngine, catalog: SearchIndexCatalog, indexes: readonly SearchIndexDefinition[]): Promise<TicketSearchEngineView> {
  const available = await catalog.available();
  if (!available) return { engine, atlas: { available, status: 'missing' } };
  return { engine, atlas: { available, status: worstSearchIndexStatus(await Promise.all(indexes.map((index) => catalog.status(index.name)))) } };
}

/** ADR-0082 §2: the organization's search engine, for its administrator (`TENANT_ADMIN`, `platformAdmin` in the panel) only. */
export class GetTicketSearchEngine {
  constructor(
    private readonly settings: TicketSearchSettings,
    private readonly catalog: SearchIndexCatalog,
    /** The Atlas Search indexes a search reads: the tickets' and the messages'. */
    private readonly indexes: readonly SearchIndexDefinition[],
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<TicketSearchEngineView, InsufficientRoleError>> {
    if (query.actor.type !== 'AGENT' || !isTenantAdmin(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(await engineOf(this.settings), this.catalog, this.indexes));
  }
}
