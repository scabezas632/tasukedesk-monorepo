/** The sizes a customer reads the widget's text at, in percent of the initial one (ADR-0175 §1). */
export const TEXT_SIZES = [100, 115, 130, 150] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** One for the browser, not one per product: the size is of the person who reads. */
const KEY = 'tasuke.widget.text-size';
/**
 * Internal: not a `tasuke:*` event and no contract with the host page. The help button and the academy are two files with a copy of this module each
 * (ADR-0170 §8), so what one chooses reaches the other through the window.
 */
const CHANGED = 'tasuke-internal-text-size';

/** The choice the storage of the browser refused, for the life of the page. */
let unkept: TextSize | undefined;

const sizeOf = (value: unknown): TextSize | undefined => TEXT_SIZES.find((size) => size === value);

function kept(): TextSize | undefined {
  try {
    const value = globalThis.localStorage.getItem(KEY);
    return value === null || value === '' ? undefined : sizeOf(Number(value));
  } catch {
    return undefined;
  }
}

/** What the customer chose, else the initial size. */
export const textSizeOf = (): TextSize => unkept ?? kept() ?? TEXT_SIZES[0];

/** The size one step up or down, or `undefined` at the end. */
export const nextTextSize = (size: TextSize, step: 1 | -1): TextSize | undefined => TEXT_SIZES[TEXT_SIZES.indexOf(size) + step];

/** Uses `size` from here on, kept or not. */
function use(size: TextSize): void {
  unkept = kept() === size ? undefined : size;
}

export function chooseTextSize(size: TextSize): void {
  try {
    globalThis.localStorage.setItem(KEY, String(size));
  } catch {
    // Private browsing or a full storage: `use` remembers it for this page.
  }
  use(size);
  window.dispatchEvent(new CustomEvent<TextSize>(CHANGED, { detail: size }));
}

/** Calls `changed` on every choice made in this page, until the returned function is called. */
export function followTextSize(changed: () => void): () => void {
  const heard = (event: Event): void => {
    const size = sizeOf((event as CustomEvent<unknown>).detail);
    if (size === undefined) return;
    use(size);
    changed();
  };
  window.addEventListener(CHANGED, heard);
  return () => window.removeEventListener(CHANGED, heard);
}
