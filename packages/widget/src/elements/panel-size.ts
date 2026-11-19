// The size of the launcher's panel that the customer chose (ADR-0117 §2 and §3): its limits, the drag and keyboard steps, and the copy kept in browser storage.
// Pure functions, so they are tested without layout; the launcher measures the window and the root font size and hands them in.

/** A panel size in CSS pixels. */
export interface PanelSize {
  readonly width: number;
  readonly height: number;
}

/** The smallest and largest size the panel takes, in CSS pixels. */
export interface PanelLimits {
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
}

/** Where a drag started: the panel's size then and the pointer's position. */
export interface DragStart {
  readonly size: PanelSize;
  readonly x: number;
  readonly y: number;
}

export type KeyboardResult = { readonly kind: 'resize'; readonly size: PanelSize } | { readonly kind: 'reset' };

const STORAGE_PREFIX = 'tasuke.widget.panel-size:';
/** Small enough for the header, the form and the reply box to keep fitting. */
const MIN_WIDTH_REM = 20;
const MIN_HEIGHT_REM = 24;
/** The launcher's `--_edge` and `--_fab`: the same expression its CSS uses for the space the panel may take. */
const EDGE_REM = 1.5;
const FAB_REM = 3;
const STEP_REM = 1;
const SHIFT_STEP_REM = 4;

/**
 * The storage key of the size for the key the widget was mounted with (ADR-0117 §3). A group's key may be the same text as a product's: it is kept apart with
 * `group:`, as the kept appearance is. No key (nothing yet, or both keys, a configuration error) keeps nothing.
 */
export function panelSizeKey(productKey: string | undefined, groupKey: string | undefined): string | undefined {
  const product = productKey?.trim();
  const group = groupKey?.trim();
  if (product && group) return undefined;
  if (product) return `${STORAGE_PREFIX}${product}`;
  if (group) return `${STORAGE_PREFIX}group:${group}`;
  return undefined;
}

const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** A kept size: JSON with two positive finite numbers, `width` and `height`. Anything else is no size. */
export function parsePanelSize(raw: string | null | undefined): PanelSize | undefined {
  if (raw === null || raw === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { width, height } = value as Record<string, unknown>;
  return isSide(width) && isSide(height) ? { width, height } : undefined;
}

// Browser storage is a convenience: a private window, a blocked site or a full quota throws, and the panel carries on at the size of this visit.

export function readPanelSize(key: string): PanelSize | undefined {
  try {
    return parsePanelSize(globalThis.localStorage?.getItem(key));
  } catch {
    return undefined;
  }
}

export function writePanelSize(key: string, size: PanelSize): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify({ width: size.width, height: size.height }));
  } catch {
    // nothing kept: the next visit opens at the initial size
  }
}

export function clearPanelSize(key: string): void {
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    // nothing to forget that could be read back
  }
}

/** The limits for a viewport: from 20rem × 24rem to the window less its edges, and the space above the «Ayuda» pill. */
export function panelLimits(viewport: PanelSize, rem: number): PanelLimits {
  return {
    minWidth: MIN_WIDTH_REM * rem,
    minHeight: MIN_HEIGHT_REM * rem,
    maxWidth: viewport.width - 2 * EDGE_REM * rem,
    maxHeight: viewport.height - FAB_REM * rem - 3 * EDGE_REM * rem,
  };
}

/** Each side between its limits, in whole pixels. When the window is smaller than the minimum, the window wins: the panel never spills out of it. */
export function clampPanelSize(size: PanelSize, limits: PanelLimits): PanelSize {
  const side = (value: number, min: number, max: number) => Math.round(Math.max(0, Math.min(max, Math.max(min, value))));
  return { width: side(size.width, limits.minWidth, limits.maxWidth), height: side(size.height, limits.minHeight, limits.maxHeight) };
}

/** The panel is anchored bottom-right: moving the top-left handle up and to the left grows it by as much. Not clamped; the caller clamps. */
export function draggedSize(start: DragStart, x: number, y: number): PanelSize {
  return { width: start.size.width + (start.x - x), height: start.size.height + (start.y - y) };
}

/**
 * What a key does on the handle: the up arrow grows the height and the down arrow shrinks it, the left arrow grows the width and the right arrow shrinks it
 * (the directions the corner moves), by 1rem, 4rem with Shift; Home goes back to the initial size. Other keys do nothing. Not clamped; the caller clamps.
 */
export function keyboardResize(size: PanelSize, event: { readonly key: string; readonly shiftKey: boolean }, rem: number): KeyboardResult | undefined {
  const step = (event.shiftKey ? SHIFT_STEP_REM : STEP_REM) * rem;
  switch (event.key) {
    case 'ArrowUp':
      return { kind: 'resize', size: { width: size.width, height: size.height + step } };
    case 'ArrowDown':
      return { kind: 'resize', size: { width: size.width, height: size.height - step } };
    case 'ArrowLeft':
      return { kind: 'resize', size: { width: size.width + step, height: size.height } };
    case 'ArrowRight':
      return { kind: 'resize', size: { width: size.width - step, height: size.height } };
    case 'Home':
      return { kind: 'reset' };
    default:
      return undefined;
  }
}
