import type { BrandLevel, PublicPageLevel, PublicPageTextLevel, ResolvedPublicPages, ResolvedPublicPageTexts } from './generated/models.js';
import { deepFreeze, resolveWidgetAppearance } from './widget-appearance.js';

/**
 * ADR-0163 §3, §5: how the API resolves the public pages of a product (the survey and the missing fields), for a client that previews a change before saving it. It mirrors
 * `resolvePublicPages` in `apps/api/src/shared/kernel/public-page-options.ts`, which stays the authority; a test of the API fails when the two drift.
 */

/** The most characters a title and any other text of the pages may have. */
export const MAX_PUBLIC_PAGE_TITLE = 120;
export const MAX_PUBLIC_PAGE_TEXT = 300;

export type PublicPageText = keyof ResolvedPublicPageTexts;

/** The texts an admin writes, in the order the API lists them, with the characters each may have. */
export const PUBLIC_PAGE_TEXT_LIMITS: Readonly<Record<PublicPageText, number>> = {
  surveyQuestion: MAX_PUBLIC_PAGE_TITLE,
  surveyThanks: MAX_PUBLIC_PAGE_TEXT,
  formTitle: MAX_PUBLIC_PAGE_TITLE,
  formIntro: MAX_PUBLIC_PAGE_TEXT,
  footer: MAX_PUBLIC_PAGE_TEXT,
};

/** The levels the public pages of a product resolve from: its own options and the organization's, each over its brand. */
export interface PublicPageLevels {
  readonly product: PublicPageLevel;
  readonly productBrand?: BrandLevel;
  readonly organization: PublicPageLevel;
  readonly organizationBrand?: BrandLevel;
}

type Languages = ResolvedPublicPages['texts'];

const DEFAULT_TEXTS: Languages = {
  es: {
    surveyQuestion: '¿Cómo te atendimos?',
    surveyThanks: 'Tu opinión nos ayuda a mejorar.',
    formTitle: 'Completa tu solicitud',
    formIntro: 'Necesitamos estos datos para avanzar.',
    footer: 'Si tienes dudas, responde al correo que recibiste.',
  },
  en: {
    surveyQuestion: 'How did we help you?',
    surveyThanks: 'Your feedback helps us improve.',
    formTitle: 'Complete your request',
    formIntro: 'We need these details to move forward.',
    footer: 'If you have any questions, reply to the e-mail you received.',
  },
};

const lookOf = ({ colors, radius, logo, theme }: PublicPageLevel): Pick<PublicPageLevel, 'colors' | 'radius' | 'logo' | 'theme'> => ({
  ...(colors !== undefined && { colors }),
  ...(radius !== undefined && { radius }),
  ...(logo !== undefined && { logo }),
  ...(theme !== undefined && { theme }),
});

/** Product > its brand > organization > its brand > Tasuke default, option by option; each text of each language, on its own. */
export function resolvePublicPages(levels: PublicPageLevels): ResolvedPublicPages {
  const { product, organization } = levels;
  const { colors, radius, logo, theme } = resolveWidgetAppearance({ ...levels, product: lookOf(product), organization: lookOf(organization) });
  const textsIn = (language: keyof Languages): ResolvedPublicPageTexts => {
    const [own, inherited]: Array<PublicPageTextLevel | undefined> = [product.texts?.[language], organization.texts?.[language]];
    return { ...DEFAULT_TEXTS[language], ...inherited, ...own };
  };
  return {
    colors,
    radius,
    logo,
    theme,
    header: product.header ?? organization.header ?? 'band',
    background: product.background ?? organization.background ?? 'tint',
    rating: product.rating ?? organization.rating ?? 'faces',
    texts: { es: textsIn('es'), en: textsIn('en') },
  };
}

/** The public pages with nothing set at any level: the Tasuke defaults. */
export const DEFAULT_PUBLIC_PAGES: ResolvedPublicPages = deepFreeze(resolvePublicPages({ product: {}, organization: {} }));
