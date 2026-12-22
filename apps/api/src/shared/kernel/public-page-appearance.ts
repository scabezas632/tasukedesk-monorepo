import { DEFAULT_WIDGET_APPEARANCE } from './widget-appearance.js';
import type { ResolvedWidgetAppearance } from './widget-appearance.js';

/** What a public page takes of the look of a product (ADR-0145 §6, ADR-0163 §2): its colours, its radius, its theme and where its logo is served. */
export interface PublicPageAppearance extends Pick<ResolvedWidgetAppearance, 'colors' | 'radius' | 'theme'> {
  /** The absolute URL of the logo of each theme; `null` without one. */
  readonly logo: { readonly light: string | null; readonly dark: string | null };
}

/** The Tasuke look, of a page that cannot name a product. */
export const DEFAULT_PUBLIC_PAGE_APPEARANCE: PublicPageAppearance = {
  colors: DEFAULT_WIDGET_APPEARANCE.colors,
  radius: DEFAULT_WIDGET_APPEARANCE.radius,
  theme: DEFAULT_WIDGET_APPEARANCE.theme,
  logo: { light: null, dark: null },
};
