import { z } from 'zod';
import { brandLevelSchema, resolvedBrandSchema, setEntriesOf, widgetAppearanceLevelSchema, widgetAppearanceOptionsSchema, widgetContrastWarningsSchema, widgetThemeSchema } from './widget-appearance.js';

/** ADR-0163 §5: a band in the header colours, the logo centred, or the name of the product alone. */
export const publicPageHeaderSchema = z.enum(['band', 'logo', 'name']).meta({ id: 'PublicPageHeader' });
export type PublicPageHeader = z.infer<typeof publicPageHeaderSchema>;

/** ADR-0163 §5: what is behind the card: a soft tone of the accent, the surface, or the accent itself. */
export const publicPageBackgroundSchema = z.enum(['tint', 'surface', 'brand']).meta({ id: 'PublicPageBackground' });
export type PublicPageBackground = z.infer<typeof publicPageBackgroundSchema>;

/** ADR-0163 §5: how the scales 1-3 and 1-5 of the survey are drawn; good or bad always has faces. */
export const publicPageRatingSchema = z.enum(['faces', 'numbers']).meta({ id: 'PublicPageRating' });
export type PublicPageRating = z.infer<typeof publicPageRatingSchema>;

/** ADR-0163 §5: the most characters a title and any other text of the pages may have. */
export const MAX_PUBLIC_PAGE_TITLE = 120;
export const MAX_PUBLIC_PAGE_TEXT = 300;

function textsShape<T extends z.ZodType>(of: (limit: number) => T) {
  const [title, text] = [of(MAX_PUBLIC_PAGE_TITLE), of(MAX_PUBLIC_PAGE_TEXT)];
  return { surveyQuestion: title, surveyThanks: text, formTitle: title, formIntro: text, footer: text };
}

const textOptionsInput = z.strictObject(textsShape((limit) => z.string().trim().min(1).max(limit).optional())).meta({ id: 'PublicPageTextOptions' });
const textLevel = z.strictObject(textsShape((limit) => z.string().min(1).max(limit).optional())).meta({ id: 'PublicPageTextLevel' });
const resolvedTexts = z.object(textsShape((limit) => z.string().min(1).max(limit))).meta({ id: 'ResolvedPublicPageTexts' });

/** What a page replaces of the brand: not its highlight, which only the portal of the academy uses (ADR-0182 §1). */
const REPLACED = { colors: true, radius: true, logo: true } as const;
const ownOptions = { theme: widgetThemeSchema.optional(), header: publicPageHeaderSchema.optional(), background: publicPageBackgroundSchema.optional(), rating: publicPageRatingSchema.optional() };

/**
 * ADR-0163 §5: one level of the public pages (the survey and the missing fields), the body that replaces the organization's or a product's. STRICT. A left-out field
 * inherits, and so does each text of each language on its own. The colours and the radius replace the brand's in these pages only. The texts are plain: white space is
 * joined into one paragraph, and HTML or a placeholder is shown as it was written. The `logo` group is accepted, so a page can send back what it read, and ignored:
 * logos change only through `.../public-pages/logos/{theme}`.
 */
export const publicPageOptionsSchema = z
  .strictObject({ ...widgetAppearanceOptionsSchema.in.pick(REPLACED).shape, ...ownOptions, texts: z.strictObject({ es: textOptionsInput.optional(), en: textOptionsInput.optional() }).optional() })
  .transform((parsed): typeof parsed => {
    const { colors, logo, texts, ...options } = parsed;
    const palettes = setEntriesOf({ light: setEntriesOf(colors?.light), dark: setEntriesOf(colors?.dark) });
    const languages = setEntriesOf({ es: setEntriesOf(texts?.es), en: setEntriesOf(texts?.en) });
    return setEntriesOf({ colors: palettes, ...options, logo: setEntriesOf(logo), texts: languages }) ?? {};
  })
  .meta({ id: 'PublicPageOptions' });
export type PublicPageOptions = z.infer<typeof publicPageOptionsSchema>;

/** ADR-0163 §5: one level of the public pages as the API keeps it, already normalised: an option left out is not set at this level and inherits. */
export const publicPageLevelSchema = z
  .strictObject({ ...widgetAppearanceLevelSchema.pick(REPLACED).shape, ...ownOptions, texts: z.strictObject({ es: textLevel.optional(), en: textLevel.optional() }).optional() })
  .meta({ id: 'PublicPageLevel' });
export type PublicPageLevel = z.infer<typeof publicPageLevelSchema>;

/** ADR-0163 §3: the public pages with every option decided. */
export const resolvedPublicPagesSchema = z
  .object({
    ...resolvedBrandSchema.omit({ tasuCategory: true }).shape, // no page shows Tasu (ADR-0185 §2)
    theme: widgetThemeSchema,
    header: publicPageHeaderSchema,
    background: publicPageBackgroundSchema,
    rating: publicPageRatingSchema,
    texts: z.object({ es: resolvedTexts, en: resolvedTexts }),
  })
  .meta({ id: 'ResolvedPublicPages' });
export type ResolvedPublicPages = z.infer<typeof resolvedPublicPagesSchema>;

const productBrandLevel = brandLevelSchema.meta({ description: "ADR-0163 §3: the product's own brand, which wins over the organization's options." });
const organizationBrandLevel = brandLevelSchema.meta({ description: "ADR-0163 §3: the organization's brand, which its own options win over." });

/** ADR-0163 §4, §5: the public pages of a product for the panel: its own options (empty: it inherits everything), every level they inherit from, and what they resolve to. */
export const productPublicPagesSchema = z
  .object({
    options: publicPageLevelSchema,
    organization: publicPageLevelSchema,
    brand: productBrandLevel,
    organizationBrand: organizationBrandLevel,
    resolved: resolvedPublicPagesSchema,
    contrastWarnings: widgetContrastWarningsSchema,
  })
  .meta({ id: 'ProductPublicPages' });
export type ProductPublicPages = z.infer<typeof productPublicPagesSchema>;

/** ADR-0163 §4, §5: the public pages of the organization for the panel, over its brand and the Tasuke defaults. */
export const organizationPublicPagesSchema = z
  .object({ options: publicPageLevelSchema, brand: organizationBrandLevel, resolved: resolvedPublicPagesSchema, contrastWarnings: widgetContrastWarningsSchema })
  .meta({ id: 'OrganizationPublicPages' });
export type OrganizationPublicPages = z.infer<typeof organizationPublicPagesSchema>;

/** ADR-0163 §4: which options of the public pages changed, for the audit trail: never their values nor a text. */
export const publicPageOptionSchema = z.enum(['colors', 'radius', 'logo', 'theme', 'header', 'background', 'rating', 'texts']);
