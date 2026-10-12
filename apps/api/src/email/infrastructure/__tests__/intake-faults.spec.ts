import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { InfrastructureIntakeFaults } from '../intake-faults.js';

const { MongoNetworkError, MongoServerError, MongoServerSelectionError } = mongoose.mongo;

/** Review round 4: an outage defers a poll and never counts toward quarantining a message; a fault of the message does. */
function labelled(label: string): InstanceType<typeof MongoServerError> {
  const error = new MongoServerError({ message: 'write conflict' });
  error.addErrorLabel(label);
  return error;
}

describe('telling an outage from a fault of the message', () => {
  const faults = new InfrastructureIntakeFaults();

  it.each<[string, unknown]>([
    ['a network error of the driver', new MongoNetworkError('connection reset')],
    ['no server to select', new MongoServerSelectionError('no primary', { error: undefined } as never)],
    ['a labelled transient transaction error', labelled('TransientTransactionError')],
    ['a connection refused', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
    ['a timeout of fetch', Object.assign(new Error('timed out'), { name: 'TimeoutError' })],
    ['a wrapped network error', new Error('could not save', { cause: new MongoNetworkError('reset') })],
  ])('treats %s as an outage', (_, error) => {
    expect(faults.isTransient(error)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a bug', new TypeError("Cannot read properties of undefined (reading 'address')")],
    ['a validation error of the store', new MongoServerError({ message: 'Document failed validation', code: 121 })],
    ['something that is not an error', 'oops'],
  ])('treats %s as a fault of the message', (_, error) => {
    expect(faults.isTransient(error)).toBe(false);
  });
});
