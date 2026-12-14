import type { AutomationTicketDirectory, AutomationTicketSummary } from '../../src/automations/application/ports/automation-ticket.directory.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** Ticketing as the automations ask it to name tickets: the ones given are the ones the actor reads. */
export class FakeAutomationTicketDirectory implements AutomationTicketDirectory {
  readonly asked: Array<{ actor: ActorRef; ticketIds: readonly string[] }> = [];

  constructor(private readonly readable: readonly AutomationTicketSummary[] = []) {}

  readableOf(actor: ActorRef, ticketIds: readonly string[]): Promise<ReadonlyMap<string, AutomationTicketSummary>> {
    this.asked.push({ actor, ticketIds });
    return Promise.resolve(new Map(this.readable.filter((ticket) => ticketIds.includes(ticket.id)).map((ticket) => [ticket.id, ticket])));
  }

  readableByNumber(_actor: ActorRef, number: string): Promise<Option<AutomationTicketSummary>> {
    const found = this.readable.find((ticket) => ticket.number === number);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}
