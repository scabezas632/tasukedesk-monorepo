import { reactive } from 'vue';

/** ADR-0084 §2: a bulk action takes at most this many tickets (the API's `MAX_BULK_ACTION_TICKETS`), so the panel never selects more. */
export const MAX_SELECTION = 100;

export interface TicketSelectionState {
  /** The marked tickets by id, in the order they were marked. */
  ids: string[];
  /** The last ticket pressed: where a Shift+click range starts. */
  anchor: string | undefined;
  /** The last mark was stopped by the cap: the bar says so until there is room again. */
  capped: boolean;
  /** A bulk action is applying: its outcome keeps only the refused tickets, so no mark is taken meanwhile. */
  locked: boolean;
}

/**
 * The tickets the agent marked in the inbox (ADR-0084 §2, §7), by id, so a refresh of the list or the 30-second poll keeps them; whoever shows the list drops the ones that left it
 * (`retain`). A checkbox or `x` marks one (`toggle`), Shift+click the range from the last one pressed to this one in the order shown (`extend`: the table's order, or the column's on
 * the board), «Seleccionar todo» every loaded ticket (`selectAll`). Never more than `max`: what would go past it is not marked, and `capped` says so.
 * While a bulk action applies the selection is `locked`: marks, ranges, «all» and clear do nothing; dropping tickets that left the list and keeping the refused ones still work.
 */
export function createTicketSelection(max: number = MAX_SELECTION) {
  const state = reactive<TicketSelectionState>({ ids: [], anchor: undefined, capped: false, locked: false });
  const has = (id: string): boolean => state.ids.includes(id);

  /** Marks the ids not yet marked, in order, while there is room; says whether any was left out. */
  function add(ids: readonly string[]): void {
    const next = [...state.ids];
    let left = false;
    for (const id of ids) {
      if (next.includes(id)) continue;
      if (next.length >= max) {
        left = true;
        continue;
      }
      next.push(id);
    }
    state.ids = next;
    state.capped = left;
  }

  function remove(ids: readonly string[]): void {
    state.ids = state.ids.filter((id) => !ids.includes(id));
    state.capped = false;
  }

  function toggle(id: string): void {
    if (state.locked) return;
    state.anchor = id;
    if (has(id)) remove([id]);
    else add([id]);
  }

  /** Shift+click: the range takes the new state of the ticket pressed (marked when it was not). Without an anchor in `order` it is a plain toggle. */
  function extend(id: string, order: readonly string[]): void {
    if (state.locked) return;
    const from = state.anchor === undefined ? -1 : order.indexOf(state.anchor);
    const to = order.indexOf(id);
    if (from === -1 || to === -1) return toggle(id);
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    const marking = !has(id);
    state.anchor = id;
    if (marking) add(from <= to ? range : [...range].reverse());
    else remove(range);
  }

  return {
    state,
    has,
    toggle,
    extend,
    selectAll(order: readonly string[]): void {
      if (!state.locked) add(order);
    },
    lock(locked: boolean): void {
      state.locked = locked;
    },
    /** Keeps the marked tickets still on screen; the anchor goes with its ticket. */
    retain(present: readonly string[]): void {
      const shown = new Set(present);
      const kept = state.ids.filter((id) => shown.has(id));
      if (kept.length !== state.ids.length) state.ids = kept;
      if (state.anchor !== undefined && !shown.has(state.anchor)) state.anchor = undefined;
    },
    /** Keeps only these of the marked tickets (after an action, the refused ones). */
    keep(ids: readonly string[]): void {
      state.ids = state.ids.filter((id) => ids.includes(id));
      state.capped = false;
    },
    clear(): void {
      if (state.locked) return;
      state.ids = [];
      state.anchor = undefined;
      state.capped = false;
    },
  };
}

export type TicketSelection = ReturnType<typeof createTicketSelection>;

/** The marked tickets of a list, in the order of the list. */
export const selectedOf = <T extends { readonly id: string }>(items: readonly T[], ids: readonly string[]): T[] => {
  const marked = new Set(ids);
  return items.filter((item) => marked.has(item.id));
};

/** The products of some tickets, once each (ADR-0084 §2: an action takes the tickets of one product). */
export const selectionProducts = (items: ReadonlyArray<{ readonly productId: string }>): string[] => [...new Set(items.map((item) => item.productId))];
