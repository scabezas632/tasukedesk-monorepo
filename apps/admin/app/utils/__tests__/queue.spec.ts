import { describe, expect, it, vi } from 'vitest';
import { neighbour, queueKey, stepTarget } from '../queue';

describe('the neighbour of a ticket in the queue', () => {
  const ids = ['a', 'b', 'c'];

  it('is the next or the previous one', () => {
    expect(neighbour(ids, 'b', 1)).toBe('c');
    expect(neighbour(ids, 'b', -1)).toBe('a');
  });

  it('stops at the ends instead of wrapping: the end of the queue is a fact the agent should feel', () => {
    expect(neighbour(ids, 'c', 1)).toBeUndefined();
    expect(neighbour(ids, 'a', -1)).toBeUndefined();
  });

  it('starts at the first one when nothing is selected, or the selection is no longer in the queue', () => {
    expect(neighbour(ids, undefined, 1)).toBe('a');
    expect(neighbour(ids, 'gone', 1)).toBe('a');
    expect(neighbour(ids, undefined, -1)).toBe('a');
  });

  it('has no neighbour in an empty queue', () => {
    expect(neighbour([], undefined, 1)).toBeUndefined();
  });
});

const key = (key: string, init: { ctrlKey?: boolean; metaKey?: boolean; target?: { tagName: string; isContentEditable?: boolean } } = {}) => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...init });

describe('the keys of the queue', () => {
  it('moves with j and k, and with the arrows', () => {
    expect(queueKey(key('j'))).toBe('next');
    expect(queueKey(key('ArrowDown'))).toBe('next');
    expect(queueKey(key('k'))).toBe('previous');
    expect(queueKey(key('ArrowUp'))).toBe('previous');
  });

  // ADR-0064 §7: the board walks its columns sideways; the table has no use for these keys and ignores them.
  it('goes sideways with h and l, and with the left and right arrows', () => {
    expect(queueKey(key('h'))).toBe('left');
    expect(queueKey(key('ArrowLeft'))).toBe('left');
    expect(queueKey(key('l'))).toBe('right');
    expect(queueKey(key('ArrowRight'))).toBe('right');
    expect(queueKey(key('l', { target: { tagName: 'INPUT' } }))).toBeUndefined();
    expect(queueKey(key('h', { ctrlKey: true }))).toBeUndefined();
  });

  it('closes with Escape', () => {
    expect(queueKey(key('Escape'))).toBe('close');
  });

  it('leaves alone a key typed into a field, and a shortcut of the browser', () => {
    expect(queueKey(key('j', { target: { tagName: 'INPUT' } }))).toBeUndefined();
    expect(queueKey(key('k', { target: { tagName: 'TEXTAREA' } }))).toBeUndefined();
    expect(queueKey(key('j', { target: { tagName: 'SELECT' } }))).toBeUndefined();
    expect(queueKey(key('j', { target: { tagName: 'DIV', isContentEditable: true } }))).toBeUndefined();
    expect(queueKey(key('j', { ctrlKey: true }))).toBeUndefined();
    expect(queueKey(key('k', { metaKey: true }))).toBeUndefined();
    expect(queueKey(key('x', { target: { tagName: 'INPUT' } }))).toBeUndefined();
    expect(queueKey(key('x', { ctrlKey: true }))).toBeUndefined();
  });

  // ADR-0084 §7: x marks or unmarks the ticket with the focus.
  it('marks the ticket with the focus with x', () => {
    expect(queueKey(key('x'))).toBe('select');
  });

  it('lets a field keep its own Escape', () => {
    expect(queueKey(key('Escape', { target: { tagName: 'INPUT' } }))).toBeUndefined();
  });
});

// The next ticket at the end of the loaded page is on the next page: loading it is part of going there, and a page that cannot be loaded leaves the agent where they are.
describe('stepping to the next or the previous ticket', () => {
  const queue = (initial: string[], more: string[] = [], failing = false) => {
    let ids = initial;
    const loadMore = vi.fn(() => {
      if (!failing) ids = [...ids, ...more];
      return Promise.resolve();
    });
    return { ids: () => ids, loadMore };
  };

  it('goes to the neighbour without loading anything in the middle of the page', async () => {
    const q = queue(['a', 'b', 'c'], ['d']);
    expect(await stepTarget('next', q.ids, 'a', q.loadMore)).toBe('b');
    expect(await stepTarget('previous', q.ids, 'b', q.loadMore)).toBe('a');
    expect(q.loadMore).not.toHaveBeenCalled();
  });

  it('loads the next page when the agent is on the last ticket, and goes to the first of it', async () => {
    const q = queue(['a', 'b'], ['c', 'd']);
    expect(await stepTarget('next', q.ids, 'b', q.loadMore)).toBe('c');
    expect(q.loadMore).toHaveBeenCalledOnce();
  });

  it('stays put when the next page cannot be loaded, and at the very end of the queue', async () => {
    const failing = queue(['a', 'b'], ['c'], true);
    expect(await stepTarget('next', failing.ids, 'b', failing.loadMore)).toBeUndefined();
    const end = queue(['a', 'b']);
    expect(await stepTarget('next', end.ids, 'b', end.loadMore)).toBeUndefined();
  });

  it('never loads for the previous ticket, and stops at the first one', async () => {
    const q = queue(['a', 'b'], ['c']);
    expect(await stepTarget('previous', q.ids, 'a', q.loadMore)).toBeUndefined();
    expect(q.loadMore).not.toHaveBeenCalled();
  });

  it('does not go anywhere when it is already on the target (nothing selected and an empty queue)', async () => {
    const q = queue([]);
    expect(await stepTarget('next', q.ids, undefined, q.loadMore)).toBeUndefined();
  });
});
