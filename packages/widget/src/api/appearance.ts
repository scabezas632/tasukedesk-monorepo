import { createClient } from '@tasuke/sdk';
import type { PublicWidgetAppearance, ResolvedWidgetColors } from '@tasuke/sdk';
import type { WidgetKey } from './widget-api.js';

/** The API and the product (or the product group, ADR-0116 §5) whose appearance an element paints with. */
export type AppearanceSource = WidgetKey & { readonly apiUrl: string };

/**
 * The appearance as the widget keeps it: the SDK's `PublicWidgetAppearance`, with the product's name (ADR-0107 point 21: the text of the logo, and the header's
 * fallback) read as optional. The current API always sends it, but an older API, or a copy kept in browser storage before it did, leaves it out, and the
 * widget then falls back as if the product had no name. So with the category of Tasu (ADR-0185 §4), as a text: a later API may answer one that this widget has not heard of.
 */
export type WidgetAppearance = Omit<PublicWidgetAppearance, 'productName' | 'tasuCategory'> & { readonly productName?: string; readonly tasuCategory?: string };

type Listener = (appearance: WidgetAppearance) => void;

interface Kept {
  readonly appearance: WidgetAppearance;
  readonly etag: string | undefined;
}

interface Entry {
  kept: Kept | undefined;
  readonly listeners: Set<Listener>;
  revalidation: Promise<void> | undefined;
}

const STORAGE_PREFIX = 'tasuke.widget.appearance:';
const HEX = /^#[0-9a-f]{6}$/;
const ROLES = ['accent', 'accentInk', 'ink', 'surface', 'edge', 'headerBackground', 'headerInk'] as const;
const THEMES = ['light', 'dark', 'auto'] as const;
const VARIANTS = ['case', 'chat'] as const;
const FONTS = ['brand', 'host'] as const;
/** A product name longer than this is not one the API sends: it caps `productName` at 1 to 100 characters, counted as code points. */
const MAX_PRODUCT_NAME = 100;
/** The category is part of the address of its images. */
const TASU_CATEGORY = /^[a-z](?:[a-z-]{0,38}[a-z])?$/;

const entries = new Map<string, Entry>();

// A group's key may equal a product's: they are kept apart. A product's keeps the form it always had, so a copy kept by an earlier visit still paints.
const keyOf = (source: AppearanceSource): string => (source.groupKey === undefined ? `${source.apiUrl}|${source.productKey}` : `${source.apiUrl}|group:${source.groupKey}`);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(options: readonly T[], value: unknown): value is T => typeof value === 'string' && (options as readonly string[]).includes(value);

const isHex = (value: unknown): value is string => typeof value === 'string' && HEX.test(value);

function paletteOf(value: unknown): ResolvedWidgetColors | undefined {
  if (!isRecord(value)) return undefined;
  const palette: Partial<Record<(typeof ROLES)[number], string>> = {};
  for (const role of ROLES) {
    const color = value[role];
    if (!isHex(color)) return undefined;
    palette[role] = color;
  }
  // The highlight of the brand (ADR-0182 §1) is only for the portal of the academy: both colours or neither, and without them the palette is whole.
  const { highlight, highlightInk } = value;
  return { ...(palette as ResolvedWidgetColors), ...(isHex(highlight) && isHex(highlightInk) && { highlight, highlightInk }) };
}

/** An absolute http(s) address, or `null`; anything else is not a logo. */
function logoOf(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A resolved appearance as `GET /v1/widget/appearance` answers it, checked field by field, or `undefined`. Its colours and radius are written into a style
 * sheet, so nothing that is not a six-digit hex colour or a whole radius of 0–24 gets through; unknown fields are dropped. `productName` and `tasuCategory` are
 * optional: one that is not a line of text, or a plain name, is left out, and the rest of the appearance still applies.
 */
export function parseAppearance(value: unknown): WidgetAppearance | undefined {
  if (!isRecord(value) || !isRecord(value['colors']) || !isRecord(value['logo'])) return undefined;
  const light = paletteOf(value['colors']['light']);
  const dark = paletteOf(value['colors']['dark']);
  const lightLogo = logoOf(value['logo']['light']);
  const darkLogo = logoOf(value['logo']['dark']);
  const { radius, font, variant, theme, tasu, seal } = value;
  if (light === undefined || dark === undefined || lightLogo === undefined || darkLogo === undefined) return undefined;
  if (typeof radius !== 'number' || !Number.isInteger(radius) || radius < 0 || radius > 24) return undefined;
  if (!oneOf(FONTS, font) || !oneOf(VARIANTS, variant) || !oneOf(THEMES, theme) || typeof tasu !== 'boolean' || typeof seal !== 'boolean') return undefined;
  const productName = productNameOf(value['productName']);
  const { tasuCategory } = value;
  return { colors: { light, dark }, font, logo: { light: lightLogo, dark: darkLogo }, radius, seal, tasu, theme, variant, ...(productName !== undefined && { productName }), ...(typeof tasuCategory === 'string' && TASU_CATEGORY.test(tasuCategory) && { tasuCategory }) };
}

function productNameOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name === '' || [...name].length > MAX_PRODUCT_NAME ? undefined : name; // code points, as the API counts: an emoji is one
}

/** Browser storage is a convenience: a private window, a blocked site or a full quota throws, and the widget carries on without it. */
function stored(key: string): Kept | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw === null || raw === undefined) return undefined;
    const value = JSON.parse(raw) as unknown;
    if (!isRecord(value)) return undefined;
    const appearance = parseAppearance(value['appearance']);
    if (appearance === undefined) return undefined;
    return { appearance, etag: typeof value['etag'] === 'string' ? value['etag'] : undefined };
  } catch {
    return undefined;
  }
}

function store(key: string, kept: Kept): void {
  try {
    globalThis.localStorage?.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify({ ...(kept.etag === undefined ? {} : { etag: kept.etag }), appearance: kept.appearance }));
  } catch {
    // nothing kept: the next page paints the defaults until its read answers
  }
}

function entryOf(source: AppearanceSource): Entry {
  const key = keyOf(source);
  let entry = entries.get(key);
  if (entry === undefined) {
    entry = { kept: stored(key), listeners: new Set(), revalidation: undefined };
    entries.set(key, entry);
  }
  return entry;
}

/** Reads the product's appearance; `false` when the read failed or answered something that is not an appearance. */
async function revalidate(source: AppearanceSource, entry: Entry): Promise<boolean> {
  // The read needs no customer token (ADR-0107 point 18): the client's bearer is never asked for, so this one has none to give.
  const key = source.groupKey === undefined ? { productKey: source.productKey } : { groupKey: source.groupKey };
  const client = createClient({ baseUrl: source.apiUrl, ...key, auth: { type: 'bearer', getToken: () => Promise.reject(new Error('The appearance read takes no token')) } });
  const etag = entry.kept?.etag;
  try {
    const result = await client.widgetAppearanceLoad(etag === undefined ? {} : { etag });
    if (result.status === 'not-modified') return true; // what was applied stays
    const appearance = parseAppearance(result.appearance);
    if (appearance === undefined) return false;
    const kept: Kept = { appearance, etag: result.etag ?? undefined };
    const changed = JSON.stringify(entry.kept?.appearance) !== JSON.stringify(appearance);
    entry.kept = kept;
    store(keyOf(source), kept);
    if (changed) for (const listener of entry.listeners) listener(appearance);
    return true;
  } catch {
    return false; // ADR-0107 point 18: a failed read keeps the cached copy, or the Tasuke defaults
  }
}

/** The appearance of a product known to this page or kept from an earlier visit, to paint at once (no flash of the defaults); `undefined` when there is none. */
export function readAppearance(source: AppearanceSource): WidgetAppearance | undefined {
  return entryOf(source).kept?.appearance;
}

/**
 * Calls `listener` whenever the appearance of the product changes. The first watcher of a product revalidates it (`If-None-Match` with the kept ETag); the
 * others share that read, so there is at most one in flight per product. A read that answers is kept for the page. A failed one (offline, an error, an answer
 * that is not an appearance) is forgotten once it settles, so it does not stick for the page: the next watcher (a later mount, or an attribute change back to
 * this product) reads again, and every watcher still there hears the answer. Returns the function that stops watching.
 */
export function watchAppearance(source: AppearanceSource, listener: Listener): () => void {
  const entry = entryOf(source);
  entry.listeners.add(listener);
  if (entry.revalidation === undefined) {
    const revalidation = revalidate(source, entry).then((answered) => {
      if (!answered && entry.revalidation === revalidation) entry.revalidation = undefined;
    });
    entry.revalidation = revalidation;
  }
  return () => entry.listeners.delete(listener);
}

/** Forgets what this page knows (tests: a new page). Browser storage stays. */
export function resetAppearances(): void {
  entries.clear();
}
