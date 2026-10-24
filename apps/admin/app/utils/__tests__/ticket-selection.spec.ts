import { describe, expect, it } from 'vitest';
import { createTicketSelection, MAX_SELECTION, selectedOf, selectionProducts } from '../ticket-selection';

const ORDER = ['a', 'b', 'c', 'd', 'e'];

describe('the selection of the inbox (ADR-0084 §2, §7)', () => {
  it('marks and unmarks a ticket by its id, in the order they were marked', () => {
    const selection = createTicketSelection();
    selection.toggle('c');
    selection.toggle('a');
    expect(selection.state.ids).toEqual(['c', 'a']);
    expect(selection.has('a')).toBe(true);
    selection.toggle('c');
    expect(selection.state.ids).toEqual(['a']);
    expect(selection.has('c')).toBe(false);
  });

  it('marks a range from the last ticket pressed to this one, in the order shown, either way', () => {
    const selection = createTicketSelection();
    selection.toggle('b');
    selection.extend('d', ORDER);
    expect(selection.state.ids).toEqual(['b', 'c', 'd']);
    selection.extend('a', ORDER);
    expect(selection.state.ids).toEqual(['b', 'c', 'd', 'a']);
  });

  it('unmarks the range when the ticket pressed with Shift was marked', () => {
    const selection = createTicketSelection();
    selection.selectAll(ORDER);
    selection.toggle('b'); // unmarked: the anchor
    selection.toggle('b'); // marked again
    selection.extend('d', ORDER);
    expect(selection.state.ids).toEqual(['a', 'e']);
  });

  it('marks just the ticket when there is no anchor, or the anchor is not in the order (another column)', () => {
    const selection = createTicketSelection();
    selection.extend('c', ORDER);
    expect(selection.state.ids).toEqual(['c']);
    selection.extend('x', ['x', 'y']);
    expect(selection.state.ids).toEqual(['c', 'x']);
  });

  it('selects every loaded ticket, keeping the ones already marked', () => {
    const selection = createTicketSelection();
    selection.toggle('d');
    selection.selectAll(ORDER);
    expect(selection.state.ids).toEqual(['d', 'a', 'b', 'c', 'e']);
  });

  it('never holds more than 100 tickets: a mark past the cap is refused and said, a range or «all» stops at it', () => {
    expect(MAX_SELECTION).toBe(100);
    const many = Array.from({ length: 120 }, (_, index) => `t${index}`);
    const selection = createTicketSelection();
    selection.selectAll(many);
    expect(selection.state.ids).toHaveLength(100);
    expect(selection.state.ids.at(-1)).toBe('t99');
    expect(selection.state.capped).toBe(true);
    selection.toggle('t110');
    expect(selection.has('t110')).toBe(false);
    expect(selection.state.capped).toBe(true);
    selection.toggle('t0'); // room again: the note goes
    expect(selection.state.capped).toBe(false);
    selection.toggle('t110');
    expect(selection.has('t110')).toBe(true);
  });

  it('honours a smaller cap', () => {
    const selection = createTicketSelection(2);
    selection.toggle('a');
    selection.extend('e', ORDER);
    expect(selection.state.ids).toEqual(['a', 'b']);
    expect(selection.state.capped).toBe(true);
  });

  it('drops the tickets that left the list, and keeps the rest', () => {
    const selection = createTicketSelection();
    selection.selectAll(['a', 'b', 'c']);
    selection.retain(['c', 'a', 'z']);
    expect(selection.state.ids).toEqual(['a', 'c']);
  });

  it('forgets the anchor that left the list: the next Shift+click marks just its ticket', () => {
    const selection = createTicketSelection();
    selection.toggle('b');
    selection.retain(['a', 'c', 'd']);
    selection.extend('d', ['a', 'c', 'd']);
    expect(selection.state.ids).toEqual(['d']);
  });

  it('keeps only some of them (the refused ones after an action), and clears', () => {
    const selection = createTicketSelection();
    selection.selectAll(ORDER);
    selection.keep(['e', 'b', 'q']);
    expect(selection.state.ids).toEqual(['b', 'e']);
    selection.clear();
    expect(selection.state.ids).toEqual([]);
    expect(selection.state.capped).toBe(false);
  });
});

// While a bulk action applies, the selection is locked: the outcome keeps only the refused tickets, so a mark made meanwhile would be lost.
describe('a locked selection', () => {
  it('takes no mark, range, «all» or clear until it is unlocked; keeping and dropping still work', () => {
    const selection = createTicketSelection();
    selection.toggle('a');
    selection.toggle('b');
    selection.lock(true);
    expect(selection.state.locked).toBe(true);
    selection.toggle('c');
    selection.toggle('a');
    selection.extend('e', ORDER);
    selection.selectAll(ORDER);
    selection.clear();
    expect(selection.state.ids).toEqual(['a', 'b']);
    selection.keep(['b']);
    expect(selection.state.ids).toEqual(['b']);
    selection.lock(false);
    selection.toggle('c');
    expect(selection.state.ids).toEqual(['b', 'c']);
  });
});

describe('the selected tickets of a list', () => {
  const items = [
    { id: 'a', productId: 'p1' },
    { id: 'b', productId: 'p2' },
    { id: 'c', productId: 'p1' },
  ];

  it('are the marked ones in the order of the list', () => {
    expect(selectedOf(items, ['c', 'a']).map((item) => item.id)).toEqual(['a', 'c']);
  });

  it('name their products once each', () => {
    expect(selectionProducts(selectedOf(items, ['a', 'c']))).toEqual(['p1']);
    expect(selectionProducts(items)).toEqual(['p1', 'p2']);
  });
});
