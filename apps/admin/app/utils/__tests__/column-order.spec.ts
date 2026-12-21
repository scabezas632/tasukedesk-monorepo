import { describe, expect, it } from 'vitest';
import { headOf, optionsOf, orderToken, splitOrder } from '../column-order';
import type { OrderColumn } from '../column-order';

const NAME: OrderColumn = { id: 'name', label: 'Name', first: 'asc', asc: 'A to Z', desc: 'Z to A' };
const LAST: OrderColumn = { id: 'last', label: 'Last message', first: 'desc', asc: 'oldest first', desc: 'newest first' };
const FILES: OrderColumn = { id: 'files', label: 'Files', first: 'asc', asc: 'with files first' };

describe('the order by a column (ADR-0161 §5)', () => {
  it('reads and writes the column and its direction as one word', () => {
    expect(orderToken('name', 'asc')).toBe('name');
    expect(orderToken('name', 'desc')).toBe('name-desc');
    expect(splitOrder('name-desc')).toEqual({ column: 'name', direction: 'desc' });
    expect(splitOrder('field:0190-desc')).toEqual({ column: 'field:0190', direction: 'desc' });
    expect(splitOrder('name')).toEqual({ column: 'name', direction: 'asc' });
  });

  it('goes from the natural direction to the other one and then back to the order of the screen', () => {
    expect(headOf(NAME, 'home', { home: 'home' })).toEqual({ direction: 'none', next: 'name', words: 'A to Z' });
    expect(headOf(NAME, 'name', { home: 'home' })).toEqual({ direction: 'ascending', next: 'name-desc', words: 'A to Z' });
    expect(headOf(NAME, 'name-desc', { home: 'home' })).toEqual({ direction: 'descending', next: 'home', words: 'Z to A' });
  });

  it('starts with the direction a person expects of the column', () => {
    expect(headOf(LAST, 'home', { home: 'home' })).toMatchObject({ direction: 'none', next: 'last-desc', words: 'newest first' });
    expect(headOf(LAST, 'last-desc', { home: 'home' })).toMatchObject({ direction: 'descending', next: 'last' });
    expect(headOf(LAST, 'last', { home: 'home' })).toMatchObject({ direction: 'ascending', next: 'home' });
  });

  it('shows the column the order of the screen is already by, which only turns around', () => {
    const screen = { home: 'home', homeAs: 'name' };
    expect(headOf(NAME, 'home', screen)).toEqual({ direction: 'ascending', next: 'name-desc', words: 'A to Z' });
    expect(headOf(NAME, 'name-desc', screen)).toMatchObject({ direction: 'descending', next: 'home' });
    expect(headOf(NAME, 'last', screen)).toMatchObject({ direction: 'none', next: 'home' }); // never two words for the same order
  });

  it('goes straight back from a column that has one direction', () => {
    expect(headOf(FILES, 'home', { home: 'home' })).toMatchObject({ direction: 'none', next: 'files' });
    expect(headOf(FILES, 'files', { home: 'home' })).toMatchObject({ direction: 'ascending', next: 'home' });
  });

  it('offers every order of the headers, the natural direction of each first', () => {
    expect(optionsOf([NAME, LAST, FILES], { home: 'home', homeAs: 'name' }, (label, words) => `${label}: ${words}`)).toEqual([
      { value: 'home', label: 'Name: A to Z' },
      { value: 'name-desc', label: 'Name: Z to A' },
      { value: 'last-desc', label: 'Last message: newest first' },
      { value: 'last', label: 'Last message: oldest first' },
      { value: 'files', label: 'Files: with files first' },
    ]);
  });
});
