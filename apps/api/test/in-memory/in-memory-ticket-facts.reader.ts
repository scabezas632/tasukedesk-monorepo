import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { GroupLabelKeys, GroupLabels, TicketFacts, TicketFactsReader } from '../../src/ticketing/application/ports/ticket-facts.reader.js';

/** `TicketFactsReader` in memory: the facts a test put, found by id and by number. */
export class InMemoryTicketFactsReader implements TicketFactsReader {
  private readonly byId = new Map<string, TicketFacts>();

  private readonly products = new Map<string, { prefix: string; name: string }>();
  private readonly statuses = new Map<string, string>();
  private readonly topics = new Map<string, string>();
  private readonly agents = new Map<string, string>();

  /** The names the groups of a count are labelled with (ADR-0128 §3), by id. */
  putLabels(labels: { products?: Record<string, { prefix: string; name: string }>; statuses?: Record<string, string>; topics?: Record<string, string>; agents?: Record<string, string> }): void {
    for (const [id, product] of Object.entries(labels.products ?? {})) this.products.set(id, product);
    for (const [id, name] of Object.entries(labels.statuses ?? {})) this.statuses.set(id, name);
    for (const [id, name] of Object.entries(labels.topics ?? {})) this.topics.set(id, name);
    for (const [id, name] of Object.entries(labels.agents ?? {})) this.agents.set(id, name);
  }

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

  labelsOf(keys: GroupLabelKeys): Promise<GroupLabels> {
    const pick = <T>(known: ReadonlyMap<string, T>, ids: readonly string[]): Map<string, T> => new Map(ids.flatMap((id) => (known.has(id) ? [[id, known.get(id) as T] as const] : [])));
    return Promise.resolve({
      products: pick(this.products, keys.productIds ?? []),
      statuses: pick(this.statuses, (keys.statuses ?? []).map((s) => s.statusId)),
      topics: pick(this.topics, (keys.topics ?? []).map((t) => t.topicId)),
      agents: pick(this.agents, keys.agentIds ?? []),
    });
  }
}
