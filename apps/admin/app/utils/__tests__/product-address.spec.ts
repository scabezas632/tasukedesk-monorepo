import { describe, expect, it } from 'vitest';
import { listOfOpenRecord, productInUse, productToFollow, requestedProduct, withoutRequestedProduct } from '../product-address';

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

describe('the list an open record goes back to when the agent chooses another product', () => {
  it('is the view a ticket was opened from, with its layout and wide view, and without the filters of the product left behind', () => {
    const query = { layout: 'kanban', full: '1', topic: ['tp-1', 'tp-2'], team: 't-1', assignee: 'a-1', sort: 'triage' };
    expect(listOfOpenRecord({ path: '/assigned/tk-1', params: { view: 'assigned', id: 'tk-1' }, query })).toEqual({ path: '/assigned', query: { layout: 'kanban', full: '1' } });
  });

  it('is the bare list for an address without parameters', () => {
    expect(listOfOpenRecord({ path: '/inbox/tk-1', params: { view: 'inbox', id: 'tk-1' }, query: {} })).toEqual({ path: '/inbox', query: {} });
  });

  it('is the queue of escalations for an escalation, without its team, which is of the product left behind', () => {
    expect(listOfOpenRecord({ path: '/escalations/e-1', params: { id: 'e-1' }, query: { teamId: 't-1' } })).toEqual({ path: '/escalations', query: {} });
  });

  it.each([
    ['the list of tickets', { path: '/inbox', params: { view: 'inbox' }, query: { topic: 'tp-1' } }],
    ['the list of tickets, its optional id empty', { path: '/inbox', params: { view: 'inbox', id: '' }, query: {} }],
    ['the queue of escalations', { path: '/escalations', params: {}, query: { teamId: 't-1' } }],
    ['a ticket in triage, which is of no product yet', { path: '/triage/tk-1', params: { id: 'tk-1' }, query: {} }],
    ['a contact, whose page spans every product', { path: '/contacts/c-1', params: { contactId: 'c-1' }, query: {} }],
    ['a page of the configuration', { path: '/product/topics', params: {}, query: {} }],
  ])('is none on %s', (_label, address) => {
    expect(listOfOpenRecord(address)).toBeUndefined();
  });
});

describe('the product to change to for the record on screen', () => {
  it('is the one of the record when it is another product of the agent', () => {
    expect(productToFollow(PRODUCTS, 'p-ibu', 'p-pay')).toBe('p-pay');
  });

  it('is none when the record is of the product in use', () => {
    expect(productToFollow(PRODUCTS, 'p-ibu', 'p-ibu')).toBeUndefined();
  });

  it('is none for a product the agent does not have: choosing it would fall back to their first one', () => {
    expect(productToFollow(PRODUCTS, 'p-ibu', 'p-other')).toBeUndefined();
  });
});
