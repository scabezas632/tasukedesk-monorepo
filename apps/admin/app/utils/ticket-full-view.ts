import { browserStorage } from './inbox-layout';
import type { LayoutStorage } from './inbox-layout';

/**
 * ADR-0068 §1: «Ampliar». On a wide screen the open ticket takes the whole workspace instead of the side panel. The address wins (`full=1`), then the agent's last choice in this
 * browser, then the side panel. The choice is a convenience kept per agent, like the view of «Actividad» (ADR-0067 §9), never a preference of the account.
 */
const FULL = '1';

/** Where the choice of an agent is kept in this browser: one key per agent, so two agents who share a browser keep their own. */
export const fullViewKey = (agentId: string): string => `tasuke.ticket.full-view.${agentId}`;

/** Whether the open ticket is widened: `full=1` in the address, else the agent's last choice, else not. Any other value of `full` is not the panel's and says nothing. */
export const fullViewOf = (query: Record<string, unknown>, stored: boolean | undefined): boolean => query.full === FULL || (stored ?? false);

/** The address keeps the mark next to the filters, and only when it is on. */
export const fullViewToRoute = (full: boolean): Record<string, string> => (full ? { full: FULL } : {});

/** The same address with the mark set to `full`: the filters, the layout and anything else in it stay. */
export function withFullView(query: Record<string, unknown>, full: boolean): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...query };
  delete rest.full;
  return { ...rest, ...fullViewToRoute(full) };
}

/** The agent's last choice in this browser; nothing when there is none, it is not one the panel writes, or the storage cannot be read. */
export function readStoredFullView(agentId: string, storage: LayoutStorage | null = browserStorage()): boolean | undefined {
  try {
    const value = storage?.getItem(fullViewKey(agentId));
    return value === FULL ? true : value === '0' ? false : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the agent's choice in this browser. A storage that refuses it is not an error: the address still holds the mark. */
export function storeFullView(agentId: string, full: boolean, storage: LayoutStorage | null = browserStorage()): void {
  try {
    storage?.setItem(fullViewKey(agentId), full ? FULL : '0');
  } catch {
    // A convenience only: without a storage the next ticket opens in the side panel.
  }
}
