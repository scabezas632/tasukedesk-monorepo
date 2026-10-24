import type { TicketSearchEngine } from './ticket-search.js';

/** ADR-0082 §2: the search engine the organization chose, as it is kept: the engine, when and by whom it was last chosen. */
export interface TicketSearchEngineSetting {
  readonly engine: TicketSearchEngine;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/**
 * Application port: the organization's ticket search settings (`ticket_search_settings`, one document per organization, ADR-0082 §2). An engine, an id and
 * an instant only: never the text of a search.
 * `undefined`: the organization never chose, which reads as the text indexes (`text`), the default.
 */
export interface TicketSearchSettings {
  engine(): Promise<TicketSearchEngineSetting | undefined>;
  chooseEngine(engine: TicketSearchEngine, at: Date, agentId: string): Promise<void>;
}
