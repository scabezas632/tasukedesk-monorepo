import { describe, expect, it } from 'vitest';
import { productInUse, requestedProduct, withoutRequestedProduct } from '../product-address';

const PRODUCTS = [
  { id: 'p-ibu', name: 'iBuilder', prefix: 'IBU' },
  { id: 'p-pay', name: 'Payments', prefix: 'PAY' },
];

describe('the product an address names', () => {
  it.each([
    ['one value', { product: 'p-pay' }, 'p-pay'],
    ['the first of repeated values', { product: ['p-pay', 'p-ibu'] }, 'p-pay'],
    ['no value', {}, undefined],
    ['an empty value', { product: '' }, undefined],
    ['a value without text', { product: null }, undefined],
  ])('reads %s', (_label, query, expected) => {
    expect(requestedProduct(query)).toBe(expected);
  });

  it('drops only the product from the address, keeping every other parameter', () => {
    expect(withoutRequestedProduct({ product: 'p-pay', status: ['NEW', 'OPEN'], sort: 'triage' })).toEqual({ status: ['NEW', 'OPEN'], sort: 'triage' });
  });
});

describe('the product in use', () => {
  it('is the one the address names when the agent has it, over the one they chose last', () => {
    expect(productInUse(PRODUCTS, 'p-ibu', 'p-pay')).toBe('p-pay');
  });

  it('ignores a product of the address the agent does not have, keeping the one they chose last', () => {
    expect(productInUse(PRODUCTS, 'p-pay', 'p-other')).toBe('p-pay');
  });

  it('is the one they chose last, else the first, when the address names none', () => {
    expect(productInUse(PRODUCTS, 'p-pay', undefined)).toBe('p-pay');
    expect(productInUse(PRODUCTS, undefined, undefined)).toBe('p-ibu');
    expect(productInUse([], 'p-pay', 'p-pay')).toBeUndefined();
  });
});
