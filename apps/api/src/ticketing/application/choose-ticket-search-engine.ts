import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { SearchEngineUnavailableError } from '../domain/ticketing.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { engineOf, viewOf } from './get-ticket-search-engine.js';
import type { TicketSearchEngineView } from './get-ticket-search-engine.js';
import type { SearchIndexCatalog, SearchIndexDefinition } from './ports/search-index-catalog.js';
import type { TicketSearchEngine } from './ports/ticket-search.js';
import type { TicketSearchSettings } from './ports/ticket-search-settings.js';

export const SEARCH_ENGINE_CHOSEN = 'ticketing.search-engine-chosen';

export interface ChooseTicketSearchEngineCommand {
  readonly actor: ActorRef;
  readonly engine: TicketSearchEngine;
  readonly correlationId?: string;
}

export type ChooseTicketSearchEngineError = InsufficientRoleError | SearchEngineUnavailableError;

/**
 * ADR-0082 §2: the organization administrator (`TENANT_ADMIN`) chooses the engine its agents search tickets with. It reaches every product, so a product
 * administrator never decides it (golden rule 9: decided here, from the `ActorRef`).
 *
 * - Atlas Search only where the store has it (`SearchEngineUnavailableError` on MongoDB Community). Choosing it creates or updates the tickets index where
 *   the organization's tickets live, every time it is chosen (so choosing it again repairs a failed or deleted index); searches keep using the text indexes
 *   until that index is ready (the search use case decides it).
 * - Going back to the text indexes is immediate and never drops the Atlas index.
 * - A real change is kept with its instant and author and recorded for the audit trail (`ticketing.search-engine-chosen`, `{ from, to }`), in one unit of
 *   work; choosing the engine already in force records nothing.
 *
 * The index is ensured BEFORE the unit of work: search index commands are DDL, which a transaction does not take, and an index created for a choice that
 * then fails to be kept is harmless (it is never used while the engine is `text`).
 */
export class ChooseTicketSearchEngine {
  constructor(
    private readonly settings: TicketSearchSettings,
    private readonly catalog: SearchIndexCatalog,
    private readonly index: SearchIndexDefinition,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChooseTicketSearchEngineCommand): Promise<Result<TicketSearchEngineView, ChooseTicketSearchEngineError>> {
    const { actor, engine } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    if (engine === 'atlas') {
      if (!(await this.catalog.available())) return Err(new SearchEngineUnavailableError());
      await this.catalog.ensure(this.index);
    }
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    const kept = await this.unitOfWork.run(async (): Promise<Result<void, ChooseTicketSearchEngineError>> => {
      const current = await engineOf(this.settings);
      if (current === engine) return Ok(undefined);
      await this.settings.chooseEngine(engine, ctx.now, actor.agentId);
      await this.events.record([eventOf(SEARCH_ENGINE_CHOSEN, { type: 'TicketSearchSettings', id: ctx.tenantId, productId: null }, { from: current, to: engine }, ctx)]);
      return Ok(undefined);
    });
    if (kept.isErr()) return kept;
    return Ok(await this.viewAfter(engine));
  }

  /**
   * The answer to a change already kept (T4 review): a catalog that cannot be read now does not turn it into a failure. Atlas is then `unknown`: available when it was
   * just chosen (the store said so a moment ago), otherwise not known (`null`, never `false`: a transient read must not disable the Atlas option, T6/T7 review); the panel
   * reads the engine again for the rest.
   */
  private async viewAfter(engine: TicketSearchEngine): Promise<TicketSearchEngineView> {
    try {
      return await viewOf(engine, this.catalog, this.index);
    } catch {
      return { engine, atlas: { available: engine === 'atlas' ? true : null, status: 'unknown' } };
    }
  }
}
