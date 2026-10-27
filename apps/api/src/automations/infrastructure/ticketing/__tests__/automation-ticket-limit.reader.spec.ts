import { describe, expect, it } from 'vitest';
import { InMemoryAutomationTicketTally } from '../../../../../test/fakes/in-memory-automation-runs.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../../../domain/automation-rule-run.js';
import { AutomationTicketLimitReaderAdapter } from '../automation-ticket-limit.reader.js';

const TICKET = '00000000-0000-7000-8000-000000000001';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('AutomationTicketLimitReaderAdapter', () => {
  it('is false below the limit and true from the limit upward', async () => {
    const tally = new InMemoryAutomationTicketTally();
    const reader = new AutomationTicketLimitReaderAdapter(tally);
    expect(await reader.limitReached(TICKET)).toBe(false);
    tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT - 1);
    expect(await reader.limitReached(TICKET)).toBe(false);
    tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT);
    expect(await reader.limitReached(TICKET)).toBe(true);
  });
});
