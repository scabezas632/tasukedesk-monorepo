import type { TicketSearch, TicketSearchCriteria, TicketSearchEngine, TicketSearchResult } from '../../src/ticketing/application/ports/ticket-search.js';

/**
 * A `TicketSearch` that answers as the engine a test names: it delegates to `inner` (the in-memory search) and says it was `engine`. A test can make it fail
 * (`failure`) or say it stopped at its candidate cap (`capped`), and reads every criteria it was asked with (`asked`).
 */
export class FakeTicketSearch implements TicketSearch {
  readonly asked: TicketSearchCriteria[] = [];
  failure: Error | undefined;
  capped = false;

  constructor(
    private readonly inner: TicketSearch,
    private readonly engine: TicketSearchEngine,
  ) {}

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    this.asked.push(criteria);
    if (this.failure !== undefined) throw this.failure;
    const { ticketIds } = await this.inner.search(criteria);
    return { ticketIds, engine: this.engine, ...(this.capped ? { capped: true } : {}) };
  }
}
