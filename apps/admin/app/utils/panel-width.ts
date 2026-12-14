import { browserStorage } from './inbox-layout';

/**
 * ADR-0146: the width somebody gives a side panel, in rem, so a panel follows the text size of the browser. It is kept in this browser, one value per panel: it says how that screen is
 * laid out, not who looks at it, and it never travels to the API.
 */
export type PanelStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PanelLimits {
  readonly min: number;
  readonly max: number;
}

/** What the content beside a panel always keeps: the inbox still reads as a list there, with its number, its subject and its status. */
export const PANEL_RESERVE = 30;

const STEP = 1;
const LONG_STEP = 4;

export const panelWidthKey = (panel: string): string => `tasuke.panel-width.${panel}`;

/** The width within its limits. A frame with no room for both gives the panel its minimum, as `clamp()` does. */
export const clampPanelWidth = (width: number, { min, max }: PanelLimits): number => Math.max(min, Math.min(width, max));

/** The column of the panel: the width chosen, cut by the stylesheet to what the window allows today, so a width chosen on a large screen is not lost on a small one. */
export const panelTrack = (width: number, min: number): string => `clamp(${String(min)}rem, ${String(width)}rem, calc(100% - ${String(PANEL_RESERVE)}rem))`;

/**
 * What a key does to a panel that stands at the end of its frame: the arrows move the edge (left grows the panel), Home and End take it to its limits and Enter back to its first width
 * (`undefined`). Nothing for any other key, nor with a modifier of the browser.
 */
export function keyedPanelWidth(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>, width: number, limits: PanelLimits): { readonly width: number | undefined } | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const step = event.shiftKey ? LONG_STEP : STEP;
  switch (event.key) {
    case 'ArrowLeft':
      return { width: clampPanelWidth(width + step, limits) };
    case 'ArrowRight':
      return { width: clampPanelWidth(width - step, limits) };
    case 'Home':
      return { width: limits.min };
    case 'End':
      return { width: clampPanelWidth(limits.max, limits) };
    case 'Enter':
      return { width: undefined };
    default:
      return undefined;
  }
}

const storageOfThisBrowser = (): PanelStorage | null => browserStorage() as PanelStorage | null;

/** The width kept for a panel; nothing when there is none, it is not a width, or the storage cannot be read. */
export function readPanelWidth(panel: string, storage: PanelStorage | null = storageOfThisBrowser()): number | undefined {
  try {
    const width = Number(storage?.getItem(panelWidthKey(panel)));
    return Number.isFinite(width) && width > 0 ? width : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the width of a panel, or forgets it (`undefined`: its first width). */
export function storePanelWidth(panel: string, width: number | undefined, storage: PanelStorage | null = storageOfThisBrowser()): void {
  try {
    if (width === undefined) storage?.removeItem(panelWidthKey(panel));
    else storage?.setItem(panelWidthKey(panel), String(width));
  } catch {
    // A convenience only: without a storage the panel opens at its first width the next time.
  }
}
