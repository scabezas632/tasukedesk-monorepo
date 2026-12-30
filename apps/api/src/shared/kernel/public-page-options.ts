import { CUSTOMER_LANGUAGES } from './reply-settings.js';
import type { CustomerLanguage } from './reply-settings.js';
import type { Result } from './result.js';
import { Ok } from './result.js';
import { characterCount } from './text.js';
import { changedOptions, deepFreeze, OPTION_PARSERS, parseGroup, parseLevel, parseOneOf, problem, resolveWidgetAppearance } from './widget-appearance.js';
import type { BrandOptions, Parsed, ResolvedBrand, SharedBrandOption, WidgetAppearanceOptions, WidgetAppearanceProblem, WidgetTheme } from './widget-appearance.js';

// ADR-0163 §5: what the organization and each product set for the two pages a customer opens from an e-mail (the survey and the missing fields), over the brand.

/** A band in the header colours, the logo centred, or the name of the product alone. */
export const PublicPageHeader = { BAND: 'band', LOGO: 'logo', NAME: 'name' } as const;
export type PublicPageHeader = (typeof PublicPageHeader)[keyof typeof PublicPageHeader];

/** What is behind the card: a soft tone of the accent, the surface, or the accent itself. */
export const PublicPageBackground = { TINT: 'tint', SURFACE: 'surface', BRAND: 'brand' } as const;
export type PublicPageBackground = (typeof PublicPageBackground)[keyof typeof PublicPageBackground];

/** How the scales 1-3 and 1-5 are drawn; good or bad always has faces. */
export const PublicPageRating = { FACES: 'faces', NUMBERS: 'numbers' } as const;
export type PublicPageRating = (typeof PublicPageRating)[keyof typeof PublicPageRating];

export const MAX_PUBLIC_PAGE_TITLE = 120;
export const MAX_PUBLIC_PAGE_TEXT = 300;

/** The texts an admin writes, with the characters each may have. */
const TEXT_LIMITS = { surveyQuestion: MAX_PUBLIC_PAGE_TITLE, surveyThanks: MAX_PUBLIC_PAGE_TEXT, formTitle: MAX_PUBLIC_PAGE_TITLE, formIntro: MAX_PUBLIC_PAGE_TEXT, footer: MAX_PUBLIC_PAGE_TEXT } as const;
export type PublicPageText = keyof typeof TEXT_LIMITS;
const TEXTS = Object.keys(TEXT_LIMITS) as PublicPageText[];

export type PublicPageTextOptions = { readonly [T in PublicPageText]?: string };
export type ResolvedPublicPageTexts = { readonly [T in PublicPageText]: string };

/** One level of the public pages (organization or product). A field left out inherits; each text of each language, on its own. */
export interface PublicPageOptions extends Pick<WidgetAppearanceOptions, SharedBrandOption> {
  readonly theme?: WidgetTheme;
  readonly header?: PublicPageHeader;
  readonly background?: PublicPageBackground;
  readonly rating?: PublicPageRating;
  readonly texts?: { readonly [L in CustomerLanguage]?: PublicPageTextOptions };
}
export type PublicPageOption = keyof PublicPageOptions;

/** Every option decided. */
export interface ResolvedPublicPages extends Pick<ResolvedBrand, SharedBrandOption> {
  readonly theme: WidgetTheme;
  readonly header: PublicPageHeader;
  readonly background: PublicPageBackground;
  readonly rating: PublicPageRating;
  readonly texts: { readonly [L in CustomerLanguage]: ResolvedPublicPageTexts };
}

const CONTROL = /\p{Cc}/u;

/** Plain text in one paragraph: a run of white space is one space. Nothing in it is read as HTML or as a placeholder; the page escapes it. */
function parseTexts(value: unknown, field: string): Parsed<PublicPageTextOptions | undefined> {
  return parseGroup(value, field, TEXTS, (raw, at) => {
    if (typeof raw !== 'string') return problem(at, 'INVALID_TEXT');
    const text = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
    const limit = TEXT_LIMITS[at.slice(field.length + 1) as PublicPageText];
    return text === '' || CONTROL.test(text) || characterCount(text) > limit ? problem(at, 'INVALID_TEXT') : Ok(text);
  });
}

const { colors, radius, logo, theme } = OPTION_PARSERS;
const PARSERS = {
  colors,
  radius,
  logo,
  theme,
  header: parseOneOf(PublicPageHeader, 'INVALID_OPTION'),
  background: parseOneOf(PublicPageBackground, 'INVALID_OPTION'),
  rating: parseOneOf(PublicPageRating, 'INVALID_OPTION'),
  texts: (value: unknown, field: string) => parseGroup(value, field, CUSTOMER_LANGUAGES, parseTexts),
} as const;

export const PUBLIC_PAGE_OPTIONS = Object.keys(PARSERS) as PublicPageOption[];

/** Normalises and validates one level from untrusted input: strict keys, the formats of the brand, and texts within their limits. A problem never carries the value. */
export function parsePublicPageOptions(input: unknown): Result<PublicPageOptions, WidgetAppearanceProblem> {
  return parseLevel<PublicPageOptions>(input, 'publicPages', PARSERS);
}

const DEFAULT_TEXTS: ResolvedPublicPages['texts'] = {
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

/** The levels the public pages of a product resolve from (ADR-0163 §3); with `product` empty, the organization's own. */
export interface PublicPageLevels {
  readonly product: PublicPageOptions;
  readonly productBrand?: BrandOptions;
  readonly organization: PublicPageOptions;
  readonly organizationBrand?: BrandOptions;
}

/** ADR-0163 §3: the pages of the product > its brand > the pages of the organization > its brand > Tasuke, option by option, with the rules of the widget for what they share. */
export function resolvePublicPages(levels: PublicPageLevels): ResolvedPublicPages {
  const { product, organization } = levels;
  const look = resolveWidgetAppearance(levels);
  const textsIn = (language: CustomerLanguage): ResolvedPublicPageTexts => ({ ...DEFAULT_TEXTS[language], ...organization.texts?.[language], ...product.texts?.[language] });
  return {
    colors: look.colors,
    radius: look.radius,
    logo: look.logo,
    theme: look.theme,
    header: product.header ?? organization.header ?? PublicPageHeader.BAND,
    background: product.background ?? organization.background ?? PublicPageBackground.TINT,
    rating: product.rating ?? organization.rating ?? PublicPageRating.FACES,
    texts: { es: textsIn('es'), en: textsIn('en') },
  };
}

export const DEFAULT_PUBLIC_PAGES: ResolvedPublicPages = deepFreeze(resolvePublicPages({ product: {}, organization: {} }));

/** Which options differ between two levels: what the audit trail names, never their values nor a text. */
export function changedPublicPageOptions(before: PublicPageOptions, after: PublicPageOptions): PublicPageOption[] {
  return changedOptions(PUBLIC_PAGE_OPTIONS, before, after);
}
