import { describe } from 'vitest';
import { InMemoryTicketSearchSettings } from '../../../../../test/in-memory/in-memory-ticket-search-settings.js';
import { ticketSearchSettingsContract } from './ticket-search-settings.contract.js';

describe('InMemoryTicketSearchSettings', () => {
  ticketSearchSettingsContract(() => Promise.resolve(new InMemoryTicketSearchSettings()));
});
