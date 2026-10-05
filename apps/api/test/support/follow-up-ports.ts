import type { FollowUpDependencies } from '../../src/ticketing/application/add-customer-message.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory } from '../fakes/fake-ticketing-ports.js';
import { InMemoryTicketNumberSequence } from '../in-memory/in-memory-ticket-number-sequence.js';

/**
 * The ports `AddCustomerMessage` needs to open a follow-up ticket (ADR-0035 section 2), as fakes. For a test that does not open one: the product takes no tickets
 * (`FakeProductIntakeDirectory` that was never offered one), so a CLOSED ticket would be refused as it would be if the product stopped taking tickets.
 */
export function followUpPorts(ids: IdGenerator): FollowUpDependencies & { readonly intake: FakeProductIntakeDirectory; readonly contacts: FakeContactDirectory; readonly numbers: InMemoryTicketNumberSequence } {
  return { intake: new FakeProductIntakeDirectory(), numbers: new InMemoryTicketNumberSequence(), contacts: new FakeContactDirectory(ids) };
}
