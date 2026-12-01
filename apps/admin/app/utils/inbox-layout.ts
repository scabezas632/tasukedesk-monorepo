import type { View } from './navigation';

/** ADR-0064 §1: the inbox is a table (the default) or a kanban board. */
export const LAYOUTS = ['table', 'kanban'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const DEFAULT_LAYOUT: Layout = 'table';
export const LAYOUT_STORAGE_KEY = 'tasuke.inbox.layout';

/** What the layout is kept in: `localStorage`, or a stand-in in the tests. */
export interface LayoutStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const isLayout = (value: unknown): value is Layout => typeof value === 'string' && (LAYOUTS as readonly string[]).includes(value);

/** The discarded tickets do not move through the workflow, so that list has no board. */
export const offersKanban = (view: View): boolean => view !== 'discarded';

/** The layout to show: the one in the address, else the agent's last choice in this browser, else the table. Always the table on the discarded list. */
export function layoutOf(query: Record<string, unknown>, view: View, stored: Layout | undefined): Layout {
  if (!offersKanban(view)) return DEFAULT_LAYOUT;
  if (isLayout(query.layout)) return query.layout;
  return stored ?? DEFAULT_LAYOUT;
}

/** The address keeps the layout next to the filters, and only when it is not the default. */
export const layoutToRoute = (layout: Layout, view: View): Record<string, string> => (layout === DEFAULT_LAYOUT || !offersKanban(view) ? {} : { layout });

/** The storage of this browser, or nothing when the browser refuses it (blocked site data, some private windows): reading `localStorage` itself may throw. */
export function browserStorage(): LayoutStorage | null {
  try {
    return (globalThis as { localStorage?: LayoutStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The agent's last choice in this browser under `key` (the inbox's by default; the escalations keep their own, ADR-0129 §1); nothing when there is none, it is not a layout, or the storage cannot be read. */
export function readStoredLayout(storage: LayoutStorage | null = browserStorage(), key: string = LAYOUT_STORAGE_KEY): Layout | undefined {
  try {
    const value = storage?.getItem(key);
    return isLayout(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the agent's choice in this browser. A storage that refuses it is not an error: the address still holds the layout. */
export function storeLayout(layout: Layout, storage: LayoutStorage | null = browserStorage(), key: string = LAYOUT_STORAGE_KEY): void {
  try {
    storage?.setItem(key, layout);
  } catch {
    // The choice is a convenience: without a storage the next visit opens the table.
  }
}
