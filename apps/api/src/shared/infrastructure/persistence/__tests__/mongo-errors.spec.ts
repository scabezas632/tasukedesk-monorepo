import { describe, expect, it } from 'vitest';
import { isDuplicateKey, isDuplicateKeyOn, isPermanentWriteError } from '../mongo-errors.js';

const duplicate = (keyPattern?: Record<string, number>) => Object.assign(new Error('E11000 dup key'), { code: 11000, keyPattern });

describe('isDuplicateKey', () => {
  it('recognises a unique index violation and nothing else', () => {
    expect(isDuplicateKey(duplicate())).toBe(true);
    expect(isDuplicateKey(Object.assign(new Error('x'), { code: 121 }))).toBe(false);
    expect(isDuplicateKey('E11000')).toBe(false);
    expect(isDuplicateKey(null)).toBe(false);
  });
});

describe('isDuplicateKeyOn', () => {
  it.each([
    ['the field alone', duplicate({ _id: 1 }), '_id', true],
    ['another index', duplicate({ number: 1 }), '_id', false],
    ['a compound index that contains the field', duplicate({ _id: 1, version: 1 }), '_id', false],
    ['an error without keyPattern: cannot tell, so it is not claimed', duplicate(), '_id', false],
    ['an error that is not a duplicate', Object.assign(new Error('x'), { code: 121, keyPattern: { _id: 1 } }), '_id', false],
  ])('%s', (_, error, field, expected) => {
    expect(isDuplicateKeyOn(error, field)).toBe(expected);
  });
});

describe('isDuplicateKeyOn with a compound index (every field named, and no other)', () => {
  it.each([
    ['exactly the fields of the index, in any order', duplicate({ productId: 1, number: 1 }), ['number', 'productId'], true],
    ['a compound index with an extra field', duplicate({ productId: 1, number: 1, version: 1 }), ['productId', 'number'], false],
    ['a compound index missing one of the fields', duplicate({ productId: 1 }), ['productId', 'number'], false],
    ['another compound index', duplicate({ productId: 1, nameKey: 1 }), ['productId', 'number'], false],
    ['no keyPattern: cannot tell, so it is not claimed', duplicate(), ['productId', 'number'], false],
    // Naming one field twice is not naming two: the caller's list must describe the index, field for field.
    ['a repeated field standing in for a second one of a two-field index', duplicate({ productId: 1, number: 1 }), ['productId', 'productId'], false],
    ['a repeated field of a one-field index', duplicate({ productId: 1 }), ['productId', 'productId'], true],
  ] as Array<[string, Error, [string, ...string[]], boolean]>)('%s', (_, error, fields, expected) => {
    expect(isDuplicateKeyOn(error, ...fields)).toBe(expected);
  });
});

describe('isPermanentWriteError', () => {
  it.each([
    ['BadValue', Object.assign(new Error('x'), { code: 2 })],
    ['TypeMismatch', Object.assign(new Error('x'), { code: 14 })],
    ['DocumentValidationFailure', Object.assign(new Error('x'), { code: 121 })],
    ['BSONObjectTooLarge', Object.assign(new Error('x'), { code: 10334 })],
    ['a Mongoose cast error', Object.assign(new Error('x'), { name: 'CastError' })],
    ['a Mongoose validation error', Object.assign(new Error('x'), { name: 'ValidationError' })],
  ])('is true for %s: the same write fails on every attempt', (_, error) => {
    expect(isPermanentWriteError(error)).toBe(true);
  });

  it.each([
    ['a duplicate key: a concurrent upsert may succeed on retry', duplicate({ _id: 1 })],
    ['a network fault', Object.assign(new Error('x'), { code: 'ECONNREFUSED' })],
    ['a plain error', new Error('mongo down')],
    ['a non-error', 'boom'],
  ])('is false for %s', (_, error) => {
    expect(isPermanentWriteError(error)).toBe(false);
  });
});
