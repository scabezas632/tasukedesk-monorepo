import { describe, expect, it } from 'vitest';
import { MAX_BULK_ACTION_TICKETS, ticketBulkActionRequestSchema, ticketBulkActionResultsSchema } from '../index.js';

const A = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-0000000000a2';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';

const issuesOf = (value: unknown) => {
  const parsed = ticketBulkActionRequestSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
};

describe('ticket bulk actions (ADR-0084 §8)', () => {
  it('caps an action at 100 tickets', () => {
    expect(MAX_BULK_ACTION_TICKETS).toBe(100);
  });

  it.each([
    [{ type: 'ASSIGN', agentId: AGENT }],
    [{ type: 'ASSIGN', agentId: null }],
    [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
    [{ type: 'SET_TOPIC', topicId: TOPIC }],
    [{ type: 'SET_STATUS_CATEGORY', category: 'SOLVED' }],
    [{ type: 'RELATE', mainTicketId: A }],
    [{ type: 'DISCARD', reason: 'SPAM' }],
    [{ type: 'RESTORE' }],
    [{ type: 'LINK_BULLETIN', bulletinId: TOPIC }],
  ])('takes the action %o', (action) => {
    expect(ticketBulkActionRequestSchema.parse({ ticketIds: [A, B], action })).toEqual({ ticketIds: [A, B], action });
  });

  it.each([
    ['an unknown type', { type: 'REPLY', body: 'Hi' }],
    ['a priority outside the fixed set', { type: 'SET_PRIORITY', priority: 'CRITICAL' }],
    ['a category that is not one', { type: 'SET_STATUS_CATEGORY', category: 'Resolved' }],
    ['a discard reason outside the set', { type: 'DISCARD', reason: 'DUPLICATE' }],
    ['a topic that is not an id', { type: 'SET_TOPIC', topicId: 'billing' }],
    ['a field of another action', { type: 'RESTORE', reason: 'SPAM' }],
    ['a missing value', { type: 'ASSIGN' }],
    ['a link to no bulletin', { type: 'LINK_BULLETIN', bulletinId: null }], // unlinking is done one ticket at a time
  ])('refuses %s', (_, action) => {
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: [A], action }).success).toBe(false);
  });

  it('takes 1 to 100 ids, strictly', () => {
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: many.slice(0, 100), action: { type: 'RESTORE' } }).success).toBe(true);
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: many, action: { type: 'RESTORE' } }).success).toBe(false);
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: [], action: { type: 'RESTORE' } }).success).toBe(false);
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: ['IBU-1042'], action: { type: 'RESTORE' } }).success).toBe(false);
    expect(ticketBulkActionRequestSchema.safeParse({ ticketIds: [A], action: { type: 'RESTORE' }, productId: B }).success).toBe(false);
  });

  it('refuses a ticket twice, in any letter case, pointing at the repeat', () => {
    expect(issuesOf({ ticketIds: [A, B, A.toUpperCase()], action: { type: 'RESTORE' } })).toEqual([{ path: ['ticketIds', 2], message: 'validation.duplicate' }]);
  });

  it('refuses a main ticket that is not one of the selected tickets', () => {
    expect(issuesOf({ ticketIds: [A], action: { type: 'RELATE', mainTicketId: B } })).toEqual([{ path: ['action', 'mainTicketId'], message: 'validation.not_selected' }]);
    expect(issuesOf({ ticketIds: [A, B], action: { type: 'RELATE', mainTicketId: B.toUpperCase() } })).toEqual([]);
  });

  it('answers the outcome of each ticket, with the code (and reason) of a refusal', () => {
    const results = {
      results: [
        { ticketId: A, outcome: 'CHANGED' },
        { ticketId: B, outcome: 'REFUSED', code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' },
      ],
    };
    expect(ticketBulkActionResultsSchema.parse(results)).toEqual(results);
    expect(ticketBulkActionResultsSchema.safeParse({ results: [{ ticketId: A, outcome: 'SKIPPED' }] }).success).toBe(false);
    expect(ticketBulkActionResultsSchema.safeParse({ results: [{ ticketId: A, outcome: 'REFUSED', code: 'not a code' }] }).success).toBe(false);
  });
});
