import { describe, expect, it } from 'vitest';
import {
  MAX_TICKET_MIGRATION_MAPPING,
  startedTicketMigrationSchema,
  startTicketMigrationRequestSchema,
  ticketMigrationPreviewSchema,
  ticketMigrationSchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AT = '2026-12-11T12:00:00.000Z';

describe('ticket migration contracts (ADR-0142 §8)', () => {
  it('reads a preview: the version, the tickets and the statuses that need a destination', () => {
    const preview = { toVersion: 3, ticketCount: 40, statusesToMap: [{ statusId: ID, category: 'OPEN', archived: true, ticketCount: 7 }], runningMigrationId: null, latestMigrationId: OTHER };
    expect(ticketMigrationPreviewSchema.parse(preview)).toEqual(preview);
    expect(ticketMigrationPreviewSchema.safeParse({ ...preview, toVersion: 0 }).success).toBe(false);
    expect(ticketMigrationPreviewSchema.safeParse({ ...preview, statusesToMap: [{ statusId: ID, category: 'DONE', archived: false, ticketCount: 1 }] }).success).toBe(false);
  });

  it('takes a request with the version and the destinations, and refuses what nobody declared, a bad id and too many pairs', () => {
    const request = { toVersion: 3, statusMapping: [{ fromStatusId: ID, toStatusId: OTHER }] };
    expect(startTicketMigrationRequestSchema.parse(request)).toEqual(request);
    expect(startTicketMigrationRequestSchema.parse({ toVersion: 3, statusMapping: [] })).toEqual({ toVersion: 3, statusMapping: [] });
    expect(startTicketMigrationRequestSchema.safeParse({ ...request, extra: 1 }).success).toBe(false);
    expect(startTicketMigrationRequestSchema.safeParse({ ...request, toVersion: 1.5 }).success).toBe(false);
    expect(startTicketMigrationRequestSchema.safeParse({ toVersion: 3 }).success).toBe(false);
    expect(startTicketMigrationRequestSchema.safeParse({ toVersion: 3, statusMapping: [{ fromStatusId: 'x', toStatusId: OTHER }] }).success).toBe(false);
    expect(startTicketMigrationRequestSchema.safeParse({ toVersion: 3, statusMapping: [{ fromStatusId: ID, toStatusId: OTHER, extra: true }] }).success).toBe(false);
    const many = Array.from({ length: MAX_TICKET_MIGRATION_MAPPING + 1 }, () => ({ fromStatusId: ID, toStatusId: OTHER }));
    expect(startTicketMigrationRequestSchema.safeParse({ toVersion: 3, statusMapping: many }).success).toBe(false);
  });

  it('answers the id of a started pass', () => {
    expect(startedTicketMigrationSchema.parse({ id: ID })).toEqual({ id: ID });
    expect(startedTicketMigrationSchema.safeParse({}).success).toBe(false);
  });

  it('reads a pass with its totals and the tickets that could not pass, each with its number and code, and drops what is not declared', () => {
    const pass = {
      id: ID, productId: PRODUCT, toVersion: 3, state: 'COMPLETED', ticketCount: 40, passedCount: 39, statusChangedCount: 7, refusedCount: 1,
      refused: [{ ticketId: OTHER, number: 'IBU-12', code: 'OPEN_ESCALATIONS' }], requestedAt: AT, finishedAt: AT,
    };
    expect(ticketMigrationSchema.parse(pass)).toEqual(pass);
    expect(ticketMigrationSchema.parse({ ...pass, version: 4 })).toEqual(pass);
    expect(ticketMigrationSchema.parse({ ...pass, state: 'RUNNING', finishedAt: null }).finishedAt).toBeNull();
    expect(ticketMigrationSchema.safeParse({ ...pass, state: 'PAUSED' }).success).toBe(false);
    expect(ticketMigrationSchema.safeParse({ ...pass, refused: [{ ticketId: OTHER, number: 'IBU-12', code: 'SOMETHING' }] }).success).toBe(false);
  });
});
