import { InMemoryTicketNumberSequence } from '../../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { describe, ticketNumberSequenceContract } from './ticket-number-sequence.contract.js';

describe('InMemoryTicketNumberSequence', () => {
  const sequence = new InMemoryTicketNumberSequence();
  ticketNumberSequenceContract(() => Promise.resolve({ sequence, reset: () => Promise.resolve(sequence.clear()) }));
});
