import { describe, expect, it } from 'vitest';
import { fullViewKey, fullViewOf, fullViewToRoute, readStoredFullView, storeFullView, withFullView } from '../ticket-full-view';

/** A storage that keeps what it is given, or one that throws on every access, like a browser with site data blocked. */
const memory = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
};
const blocked = {
  getItem: (): string | null => {
    throw new Error('SecurityError');
  },
  setItem: (): void => {
    throw new Error('QuotaExceededError');
  },
};

// ADR-0068 §1: «Ampliar». The address wins (`full=1`), then the agent's last choice in this browser, then the side panel.
describe('the wide view of the open ticket', () => {
  it('is on when the address says full=1, whatever was chosen before', () => {
    expect(fullViewOf({ full: '1' }, undefined)).toBe(true);
    expect(fullViewOf({ full: '1' }, false)).toBe(true);
  });

  it('follows the last choice when the address says nothing, and is off without one', () => {
    expect(fullViewOf({}, true)).toBe(true);
    expect(fullViewOf({}, false)).toBe(false);
    expect(fullViewOf({}, undefined)).toBe(false);
  });

  it('reads only full=1 in the address: any other value leaves it to the last choice', () => {
    expect(fullViewOf({ full: 'yes' }, undefined)).toBe(false);
    expect(fullViewOf({ full: ['1', '1'] }, false)).toBe(false);
    expect(fullViewOf({ full: '0' }, true)).toBe(true);
  });

  it('is written in the address only when it is on', () => {
    expect(fullViewToRoute(true)).toEqual({ full: '1' });
    expect(fullViewToRoute(false)).toEqual({});
  });

  it('replaces the mark of an address and keeps everything else in it', () => {
    expect(withFullView({ priority: 'URGENT', layout: 'kanban' }, true)).toEqual({ priority: 'URGENT', layout: 'kanban', full: '1' });
    expect(withFullView({ priority: 'URGENT', full: '1' }, false)).toEqual({ priority: 'URGENT' });
    expect(withFullView({ full: 'yes' }, true)).toEqual({ full: '1' });
  });
});

// One key per agent, as the view of «Actividad» (ADR-0067 §9): two agents who share a browser keep their own.
describe('the choice kept in this browser', () => {
  it('is kept per agent and read back', () => {
    const storage = memory();
    storeFullView('a1', true, storage);
    storeFullView('a2', false, storage);
    expect(storage.values.get(fullViewKey('a1'))).toBe('1');
    expect(readStoredFullView('a1', storage)).toBe(true);
    expect(readStoredFullView('a2', storage)).toBe(false);
    expect(readStoredFullView('a3', storage)).toBeUndefined();
  });

  it('is nothing when the stored value is not one the panel writes', () => {
    expect(readStoredFullView('a1', memory({ [fullViewKey('a1')]: 'wide' }))).toBeUndefined();
  });

  it('is a convenience: a storage that refuses it is neither read nor an error', () => {
    expect(readStoredFullView('a1', blocked)).toBeUndefined();
    expect(() => storeFullView('a1', true, blocked)).not.toThrow();
    expect(readStoredFullView('a1', null)).toBeUndefined();
  });
});
