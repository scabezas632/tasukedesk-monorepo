import { describe, expect, it } from 'vitest';
import { LAYOUT_STORAGE_KEY, readStoredLayout, storeLayout } from '../inbox-layout';
import { ESCALATION_LAYOUT_STORAGE_KEY, escalationLayoutOf, escalationLayoutToRoute, readEscalationLayout, storeEscalationLayout } from '../escalation-layout';

const memory = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
};

// ADR-0129 §1: the two escalation screens share «Tabla / Kanban» with the rules of the inbox, and keep the last choice apart from it.
describe('the layout of the escalations', () => {
  it('is the kanban when the address says so, the table when it says table, whatever was chosen before', () => {
    expect(escalationLayoutOf({ layout: 'kanban' }, undefined)).toBe('kanban');
    expect(escalationLayoutOf({ layout: 'table' }, 'kanban')).toBe('table');
  });

  it('follows the last choice when the address says nothing or something unknown, and is the table without one', () => {
    expect(escalationLayoutOf({}, 'kanban')).toBe('kanban');
    expect(escalationLayoutOf({ layout: 'grid' }, 'kanban')).toBe('kanban');
    expect(escalationLayoutOf({}, undefined)).toBe('table');
  });

  it('is written in the address only when it is the kanban', () => {
    expect(escalationLayoutToRoute('kanban')).toEqual({ layout: 'kanban' });
    expect(escalationLayoutToRoute('table')).toEqual({});
  });

  it('is kept under its own key, shared by both screens and apart from the inbox', () => {
    const storage = memory();
    storeEscalationLayout('kanban', storage);
    expect(ESCALATION_LAYOUT_STORAGE_KEY).toBe('tasuke.escalations.layout');
    expect(storage.values.get('tasuke.escalations.layout')).toBe('kanban');
    expect(storage.values.has(LAYOUT_STORAGE_KEY)).toBe(false);
    expect(readEscalationLayout(storage)).toBe('kanban');
    expect(readStoredLayout(storage)).toBeUndefined();
  });

  it('keeps the inbox key as the default of the shared helpers', () => {
    const storage = memory();
    storeLayout('kanban', storage);
    expect(storage.values.get('tasuke.inbox.layout')).toBe('kanban');
    expect(readEscalationLayout(storage)).toBeUndefined();
  });
});
