import { parseBrand } from '../../kernel/widget-appearance.js';
import type { BrandColorOptions, BrandOptions, WidgetAppearanceProblem } from '../../kernel/widget-appearance.js';
import type { Result } from '../../kernel/result.js';

/** ADR-0182 §1: the highlight of a brand, by theme, as it is stored: beside the brand and not in it. An earlier version refuses to read a brand with a colour it does not know, and does not see this one. */
export interface BrandHighlightDoc {
  light?: string;
  dark?: string;
}

interface BrandDoc {
  colors?: { light?: Record<string, string>; dark?: Record<string, string> };
}

/** A brand as the two values that are stored. The first one is what an earlier version reads. */
export function splitHighlight<D extends BrandDoc>(brand: BrandOptions): { readonly brand: D; readonly highlight: BrandHighlightDoc | null } {
  const { colors, ...options } = brand;
  const [light, dark] = [apart(colors?.light), apart(colors?.dark)];
  const rest = { ...(light.others && { light: light.others }), ...(dark.others && { dark: dark.others }) };
  const highlight = { ...(light.highlight && { light: light.highlight }), ...(dark.highlight && { dark: dark.highlight }) };
  const plain = { ...options, ...(Object.keys(rest).length > 0 && { colors: rest }) };
  return { brand: JSON.parse(JSON.stringify(plain)) as D, highlight: Object.keys(highlight).length > 0 ? highlight : null };
}

function apart({ highlight, ...others }: BrandColorOptions = {}): { readonly highlight?: string | undefined; readonly others?: object | undefined } {
  return { highlight, others: Object.keys(others).length > 0 ? others : undefined };
}

/** Both of them as the brand they are of, parsed again: anything the kernel would not accept is corruption, which the caller says. */
export function brandOf(doc: BrandDoc, highlight: BrandHighlightDoc | null | undefined): Result<BrandOptions, WidgetAppearanceProblem> {
  const colored = (theme: 'light' | 'dark') => ({ ...doc.colors?.[theme], ...(highlight?.[theme] !== undefined && { highlight: highlight[theme] }) });
  return parseBrand({ ...doc, colors: { light: colored('light'), dark: colored('dark') } });
}
