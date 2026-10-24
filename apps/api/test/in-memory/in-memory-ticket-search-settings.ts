import type { TicketSearchEngineSetting, TicketSearchSettings } from '../../src/ticketing/application/ports/ticket-search-settings.js';
import type { TicketSearchEngine } from '../../src/ticketing/application/ports/ticket-search.js';

/** `TicketSearchSettings` of one organization in memory: the last choice wins, as the Mongo upsert does. */
export class InMemoryTicketSearchSettings implements TicketSearchSettings {
  setting: TicketSearchEngineSetting | undefined;

  engine(): Promise<TicketSearchEngineSetting | undefined> {
    return Promise.resolve(this.setting);
  }

  chooseEngine(engine: TicketSearchEngine, at: Date, agentId: string): Promise<void> {
    this.setting = { engine, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }
}
