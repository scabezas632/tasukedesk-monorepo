import { describe, expect, it } from 'vitest';
import { startTicketMigrationBody, ticketMigrationParams } from '../../../server/utils/ticket-migration-schemas';

const id = '3f6c1b0e-6a5e-4c55-9f0e-0a7c2b1d9e11';
const other = '8a1d2e3f-4b5c-4d6e-8f70-1a2b3c4d5e6f';

describe('what the panel sends to start a pass of tickets (ADR-0142 section 8)', () => {
  it('accepts the target version with a destination for each status', () => {
    const body = { toVersion: 3, statusMapping: [{ fromStatusId: id, toStatusId: other }] };
    expect(startTicketMigrationBody.parse(body)).toEqual(body);
    expect(startTicketMigrationBody.parse({ toVersion: 3, statusMapping: [] })).toEqual({ toVersion: 3, statusMapping: [] });
  });

  it.each([
    ['a version that is not a positive integer', { toVersion: 0, statusMapping: [] }],
    ['a fractional version', { toVersion: 1.5, statusMapping: [] }],
    ['no mapping', { toVersion: 2 }],
    ['an id that is not one', { toVersion: 2, statusMapping: [{ fromStatusId: 'x', toStatusId: other }] }],
    ['an unknown member', { toVersion: 2, statusMapping: [], force: true }],
    ['an unknown member of a pair', { toVersion: 2, statusMapping: [{ fromStatusId: id, toStatusId: other, note: 'x' }] }],
  ])('refuses %s', (_name, body) => {
    expect(startTicketMigrationBody.safeParse(body).success).toBe(false);
  });

  it('wants the product and the pass as ids', () => {
    expect(ticketMigrationParams.safeParse({ productId: id, migrationId: other }).success).toBe(true);
    expect(ticketMigrationParams.safeParse({ productId: id, migrationId: 'preview' }).success).toBe(false);
  });
});
