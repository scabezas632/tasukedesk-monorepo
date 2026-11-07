import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { TicketFacts, TicketFactsReader } from '../../src/ticketing/application/ports/ticket-facts.reader.js';

/** `TicketFactsReader` in memory: the facts a test put, found by id and by number. */
export class InMemoryTicketFactsReader implements TicketFactsReader {
  private readonly byId = new Map<string, TicketFacts>();

  put(facts: TicketFacts): void {
    this.byId.set(facts.ticketId, facts);
  }

  idOfNumber(number: string): Promise<Option<string>> {
    const found = [...this.byId.values()].find((facts) => facts.number === number);
    return Promise.resolve(found === undefined ? None : Some(found.ticketId));
  }

  factsOf(ticketId: string): Promise<Option<TicketFacts>> {
    const found = this.byId.get(ticketId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}
