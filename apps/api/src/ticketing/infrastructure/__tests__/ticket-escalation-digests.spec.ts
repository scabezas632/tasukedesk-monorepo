import mongoose, { mongo } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { SlaReadUnavailableError } from '../../../escalations/application/ports/sla-read-unavailable.error.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import { TicketEscalationDigests } from '../ticket-escalation-digests.js';

const TICKET = '00000000-0000-7000-8000-0000000000b1';

/** A collection of tickets whose every read fails with `error`. */
const failing = (error: Error): TenantScopedCollection<TicketDoc> => ({ find: () => Promise.reject(error) }) as unknown as TenantScopedCollection<TicketDoc>;

describe('TicketEscalationDigests: a read of the SLA facts that fails (R3 review)', () => {
  it.each([
    ['a store that cannot be reached', new mongo.MongoNetworkError('connection reset')],
    ['a store that answers with an error', new mongo.MongoServerError({ message: 'not primary', code: 10107 })],
    ['a failed fetch of a transport', new TypeError('fetch failed')],
    ['a server Mongoose could not select', new mongoose.Error.MongooseServerSelectionError('Server selection timed out after 30000 ms')],
    ['an operation Mongoose buffered until it timed out', new mongoose.Error('Operation `tickets.find()` buffering timed out after 10000ms')],
  ])('translates %s into SlaReadUnavailableError, with the cause kept', async (_, error) => {
    const digests = new TicketEscalationDigests(failing(error));
    for (const read of [() => digests.slaFactsOf(TICKET), () => digests.slaFactsOfMany([TICKET])]) {
      const thrown = await read().catch((e: unknown) => e);
      expect(thrown).toBeInstanceOf(SlaReadUnavailableError);
      expect((thrown as Error).cause).toBe(error);
    }
  });

  it.each([
    ['a TypeError of a bug', new TypeError('Cannot read properties of undefined')],
    ['a plain Error', new Error('Unexpected state')],
    ['a Mongoose cast error (a bug or storage we did not write)', new mongoose.Error.CastError('UUID', 'x', '_id')],
    ['another Mongoose error', new mongoose.Error('Model is not defined')],
  ])('lets %s surface as it is', async (_, error) => {
    await expect(new TicketEscalationDigests(failing(error)).slaFactsOf(TICKET)).rejects.toBe(error);
    await expect(new TicketEscalationDigests(failing(error)).slaFactsOfMany([TICKET])).rejects.toBe(error);
  });
});
