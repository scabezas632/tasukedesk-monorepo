import { parseBrand } from '../../kernel/widget-appearance.js';
import type { BrandColorOptions, BrandOptions, WidgetAppearanceProblem } from '../../kernel/widget-appearance.js';
import type { Result } from '../../kernel/result.js';

/** ADR-0182 §1: the highlight of a brand, by theme. */
export interface BrandHighlightDoc {
  light?: string;
  dark?: string;
}

/**
 * What of a brand is stored beside it and not in it: its highlight and the category of Tasu (ADR-0185 §1). An earlier version refuses to read a brand with an option it
 * does not know, and does not see these. `null` or absent: not set.
 */
export interface BesideBrandDocs {
  readonly highlight?: BrandHighlightDoc | null | undefined;
  readonly tasuCategory?: string | null | undefined;
}

interface BrandDoc {
  colors?: { light?: Record<string, string>; dark?: Record<string, string> };
}

/** A brand as the values that are stored. The first one is what an earlier version reads. */
export function splitStoredBrand<D extends BrandDoc>(options: BrandOptions): { readonly brand: D } & { readonly [K in keyof Required<BesideBrandDocs>]: NonNullable<BesideBrandDocs[K]> | null } {
  const { colors, tasuCategory, ...others } = options;
  const [light, dark] = [apart(colors?.light), apart(colors?.dark)];
  const rest = { ...(light.others && { light: light.others }), ...(dark.others && { dark: dark.others }) };
  const highlight = { ...(light.highlight && { light: light.highlight }), ...(dark.highlight && { dark: dark.highlight }) };
  const plain = { ...others, ...(Object.keys(rest).length > 0 && { colors: rest }) };
  return { brand: JSON.parse(JSON.stringify(plain)) as D, highlight: Object.keys(highlight).length > 0 ? highlight : null, tasuCategory: tasuCategory ?? null };
}

function apart({ highlight, ...others }: BrandColorOptions = {}): { readonly highlight?: string | undefined; readonly others?: object | undefined } {
  return { highlight, others: Object.keys(others).length > 0 ? others : undefined };
}

/** All of them as the brand they are of, parsed again: anything the kernel would not accept is corruption, which the caller says. */
export function storedBrandOf(doc: BrandDoc, { highlight, tasuCategory }: BesideBrandDocs): Result<BrandOptions, WidgetAppearanceProblem> {
  const colored = (theme: 'light' | 'dark') => ({ ...doc.colors?.[theme], ...(highlight?.[theme] !== undefined && { highlight: highlight[theme] }) });
  return parseBrand({ ...doc, colors: { light: colored('light'), dark: colored('dark') }, ...(tasuCategory !== undefined && tasuCategory !== null && { tasuCategory }) });
}
