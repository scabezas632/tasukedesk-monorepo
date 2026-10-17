import { describe, expect, it } from 'vitest';
import { LAYOUT_STORAGE_KEY, layoutOf, layoutToRoute, readStoredLayout, storeLayout } from '../inbox-layout';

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

// ADR-0064 §1: «Tabla / Kanban». The address wins, then the agent's last choice in this browser, then the table.
describe('the layout of the inbox', () => {
  it('is the kanban when the address says so', () => {
    expect(layoutOf({ layout: 'kanban' }, 'inbox', undefined)).toBe('kanban');
    expect(layoutOf({ layout: 'kanban' }, 'assigned', 'table')).toBe('kanban');
  });

  it('is the table when the address says so, whatever was chosen before', () => {
    expect(layoutOf({ layout: 'table' }, 'inbox', 'kanban')).toBe('table');
  });

  it('follows the last choice when the address says nothing, and is the table without one', () => {
    expect(layoutOf({}, 'inbox', 'kanban')).toBe('kanban');
    expect(layoutOf({}, 'unassigned', 'table')).toBe('table');
    expect(layoutOf({}, 'inbox', undefined)).toBe('table');
  });

  it('ignores a layout it does not know', () => {
    expect(layoutOf({ layout: 'grid' }, 'inbox', undefined)).toBe('table');
    expect(layoutOf({ layout: ['kanban', 'table'] }, 'inbox', undefined)).toBe('table');
  });

  it('is always the table on the discarded list, whatever the address or the last choice say', () => {
    expect(layoutOf({ layout: 'kanban' }, 'discarded', 'kanban')).toBe('table');
    expect(layoutOf({}, 'discarded', 'kanban')).toBe('table');
  });

  it('is written in the address only when it is the kanban', () => {
    expect(layoutToRoute('kanban', 'inbox')).toEqual({ layout: 'kanban' });
    expect(layoutToRoute('table', 'inbox')).toEqual({});
    expect(layoutToRoute('kanban', 'discarded')).toEqual({});
  });
});

describe('the last choice of layout in this browser', () => {
  it('is kept and read back', () => {
    const storage = memory();
    storeLayout('kanban', storage);
    expect(storage.values.get(LAYOUT_STORAGE_KEY)).toBe('kanban');
    expect(readStoredLayout(storage)).toBe('kanban');
  });

  it('is nothing when none was kept, or what was kept is not a layout', () => {
    expect(readStoredLayout(memory())).toBeUndefined();
    expect(readStoredLayout(memory({ [LAYOUT_STORAGE_KEY]: 'grid' }))).toBeUndefined();
  });

  it('is nothing, and keeping it does nothing, when the browser refuses the storage', () => {
    expect(readStoredLayout(blocked)).toBeUndefined();
    expect(() => storeLayout('kanban', blocked)).not.toThrow();
  });

  it('is nothing when there is no storage at all', () => {
    expect(readStoredLayout(null)).toBeUndefined();
    expect(() => storeLayout('table', null)).not.toThrow();
  });
});
