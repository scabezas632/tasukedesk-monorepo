import { describe, expect, it } from 'vitest';
import { neighbour, queueKey } from '../queue';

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
    expect(queueKey(key('x'))).toBeUndefined();
  });

  it('lets a field keep its own Escape', () => {
    expect(queueKey(key('Escape', { target: { tagName: 'INPUT' } }))).toBeUndefined();
  });
});
