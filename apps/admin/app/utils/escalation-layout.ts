import { DEFAULT_LAYOUT, isLayout, readStoredLayout, storeLayout } from './inbox-layout';
import type { Layout, LayoutStorage } from './inbox-layout';

/** ADR-0129 §1: where the last choice of «Tabla / Kanban» of the two escalation screens is kept in this browser, apart from the inbox's. */
export const ESCALATION_LAYOUT_STORAGE_KEY = 'tasuke.escalations.layout';

/** The layout to show: the one in the address, else the agent's last choice in this browser, else the table (ADR-0064 §1, which the escalations follow). */
export function escalationLayoutOf(query: Record<string, unknown>, stored: Layout | undefined): Layout {
  if (isLayout(query.layout)) return query.layout;
  return stored ?? DEFAULT_LAYOUT;
}

/** The address keeps the layout next to the filters, and only when it is not the default. */
export const escalationLayoutToRoute = (layout: Layout): Record<string, string> => (layout === DEFAULT_LAYOUT ? {} : { layout });

/** The agent's last choice in this browser, shared by «Derivaciones» and «Mis derivaciones»; nothing when there is none. */
export const readEscalationLayout = (storage?: LayoutStorage | null): Layout | undefined => (storage === undefined ? readStoredLayout(undefined, ESCALATION_LAYOUT_STORAGE_KEY) : readStoredLayout(storage, ESCALATION_LAYOUT_STORAGE_KEY));

/** Keeps the agent's choice in this browser; a storage that refuses it is not an error (the address still holds the layout). */
export const storeEscalationLayout = (layout: Layout, storage?: LayoutStorage | null): void =>
  storage === undefined ? storeLayout(layout, undefined, ESCALATION_LAYOUT_STORAGE_KEY) : storeLayout(layout, storage, ESCALATION_LAYOUT_STORAGE_KEY);
