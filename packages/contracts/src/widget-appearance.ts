import { z } from 'zod';

/** ADR-0107 §15: `#rrggbb` only; the API stores it in lower case. */
export const hexColorInput = z.string().regex(/^#[0-9a-fA-F]{6}$/).toLowerCase();
/** A colour as the API answers it: `#rrggbb`, lower case. */
export const hexColor = z.string().regex(/^#[0-9a-f]{6}$/);

/** ADR-0107 §21: an opaque reference to an uploaded logo, safe in a URL path segment. */
const widgetLogoRef = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const widgetFontSchema = z.enum(['brand', 'host']).meta({ id: 'WidgetFont' });
export type WidgetFont = z.infer<typeof widgetFontSchema>;

export const widgetVariantSchema = z.enum(['case', 'chat']).meta({ id: 'WidgetVariant' });
export type WidgetVariant = z.infer<typeof widgetVariantSchema>;

/** ADR-0097: the theme the widget starts in; `auto` follows the visitor's system. */
export const widgetThemeSchema = z.enum(['light', 'dark', 'auto']).meta({ id: 'WidgetTheme' });
export type WidgetTheme = z.infer<typeof widgetThemeSchema>;

/** ADR-0185 §1: which company Tasu, the mascot, is dressed for; `general` is the one of always. */
export const tasuCategorySchema = z.enum(['general', 'construction']).meta({ id: 'TasuCategory' });
export type TasuCategory = z.infer<typeof tasuCategorySchema>;

export const MAX_WIDGET_RADIUS = 24;
const radius = z.number().int().min(0).max(MAX_WIDGET_RADIUS);

function colorsShape<T extends z.ZodType>(color: T) {
  return { accent: color, accentInk: color, ink: color, surface: color, edge: color, headerBackground: color, headerInk: color };
}

export const widgetColorOptionsSchema = z.strictObject(colorsShape(hexColorInput.optional())).meta({ id: 'WidgetColorOptions' });

/** ADR-0182 §1: the colours of the brand: those of the widget and the highlight, which only the portal of the academy uses. */
const brandColorOptionsSchema = z.strictObject({ ...colorsShape(hexColorInput.optional()), highlight: hexColorInput.optional() }).meta({ id: 'BrandColorOptions' });

const resolvedWidgetColorsSchema = z
  .object({
    ...colorsShape(hexColor),
    highlight: hexColor.optional().meta({ description: 'ADR-0182 §1: what the brand chose to mark where to go on in the portal of the academy, which is all that uses it; left out when no level sets it.' }),
    highlightInk: hexColor.optional().meta({ description: 'What is written on the highlight: the dark one of the ink and the surface, or white, whichever reads best; left out without it.' }),
  })
  .meta({ id: 'ResolvedWidgetColors' });

/** The entries of a group that are set; `undefined` when none is, so an empty group sets nothing (the API's parser drops it the same way). */
export function setEntriesOf<T extends object>(group: T | undefined): T | undefined {
  if (group === undefined) return undefined;
  const entries = Object.entries(group).filter(([, value]) => value !== undefined);
  return entries.length === 0 ? undefined : (Object.fromEntries(entries) as T);
}

/**
 * One level of the widget appearance (ADR-0107 §15, §21, §22): the body that replaces the organization's or a product's. STRICT. Every field may be left
 * out, and a left-out field inherits (product from the organization, organization from the Tasuke defaults). A left-out edge derives from the ink and the
 * surface; a left-out header from the accent and its ink. An empty colour or logo group is dropped: it sets nothing. Contrast is checked on the resolved
 * pairs (422 `INVALID_WIDGET_APPEARANCE` for the shape). The `logo` group is accepted, so a page can send back what it read, and ignored by both PUTs: logos
 * change only through their upload and removal routes (`.../widget-appearance/logos/{theme}`, ADR-0107 §21).
 */
export const widgetAppearanceOptionsSchema = z
  .strictObject({
    colors: z.strictObject({ light: widgetColorOptionsSchema.optional(), dark: widgetColorOptionsSchema.optional() }).optional(),
    radius: radius.optional(),
    font: widgetFontSchema.optional(),
    variant: widgetVariantSchema.optional(),
    tasu: z.boolean().optional(),
    seal: z.boolean().optional(),
    theme: widgetThemeSchema.optional(),
    logo: z.strictObject({ light: widgetLogoRef.optional(), dark: widgetLogoRef.optional() }).optional(),
  })
  .transform((parsed): typeof parsed => {
    const { colors, logo, ...options } = parsed;
    const palettes = setEntriesOf({ light: setEntriesOf(colors?.light), dark: setEntriesOf(colors?.dark) });
    return setEntriesOf({ colors: palettes, ...options, logo: setEntriesOf(logo) }) ?? {};
  })
  .meta({ id: 'WidgetAppearanceOptions' });
export type WidgetAppearanceOptions = z.infer<typeof widgetAppearanceOptionsSchema>;

/**
 * The appearance with every option decided (ADR-0107 §18, §22): product, then organization, then the Tasuke defaults. A dark logo left out everywhere
 * is the light one; `null` means no logo at any level. Configuration, not personal data.
 */
export const resolvedWidgetAppearanceSchema = z
  .object({
    colors: z.object({ light: resolvedWidgetColorsSchema, dark: resolvedWidgetColorsSchema }),
    radius,
    font: widgetFontSchema,
    variant: widgetVariantSchema,
    tasu: z.boolean(),
    seal: z.boolean(),
    theme: widgetThemeSchema,
    logo: z.object({ light: widgetLogoRef.nullable(), dark: widgetLogoRef.nullable() }),
    tasuCategory: tasuCategorySchema,
  })
  .meta({ id: 'ResolvedWidgetAppearance' });
export type ResolvedWidgetAppearance = z.infer<typeof resolvedWidgetAppearanceSchema>;

/**
 * `GET /v1/widget/appearance` (ADR-0107 §18, §22): what the widget reads by its `product-key` before anyone signs in. The appearance already resolved
 * (product, then organization, then the Tasuke defaults): no author, nothing about a person. Each logo is the absolute public URL of the image for that theme
 * (`/v1/widget/logos/{productId}/{ref}` on the API's public URL, content-addressed, so it changes with the image), or `null` when there is none; a missing dark
 * logo is the light one. `productName` is the product's current name: the logo's alt text, and the header's text when there is no logo and no Tasuke brand (§21).
 */
export const publicWidgetAppearanceSchema = z
  .object({
    colors: z.object({ light: resolvedWidgetColorsSchema, dark: resolvedWidgetColorsSchema }),
    radius,
    font: widgetFontSchema,
    variant: widgetVariantSchema,
    tasu: z.boolean(),
    seal: z.boolean(),
    theme: widgetThemeSchema,
    logo: z
      .object({ light: z.url({ protocol: /^https?$/ }).nullable(), dark: z.url({ protocol: /^https?$/ }).nullable() })
      .meta({ description: 'The absolute public URL of the logo for each theme (a missing dark logo is the light one), or null when there is none.' }),
    tasuCategory: tasuCategorySchema,
    // The domain's bound (`MAX_NAME` in apps/api/src/products/domain/product.ts): 1 to 100 characters counted in code points. Zod 4 `.min()`/`.max()` count
    // code points too, so a name of 100 emoji passes both. Contracts cannot import the API, so the two numbers are kept equal by hand, pinned by a test.
    productName: z
      .string()
      .min(1)
      .max(100)
      .meta({ description: "The product's current name: the logo's alt text, and the header's text when there is no logo and no Tasuke brand." }),
  })
  .meta({ id: 'PublicWidgetAppearance' });
export type PublicWidgetAppearance = z.infer<typeof publicWidgetAppearanceSchema>;

const colorsLevelShape = colorsShape(hexColor.optional());

/**
 * One level of the widget appearance as the API keeps it (ADR-0107 §22): what a GET answers for the organization's or a product's own options. The same fields
 * as the PUT body, already normalised (lower-case colours, no empty group), without a transform: an option left out is not set at this level and inherits.
 */
export const widgetAppearanceLevelSchema = z
  .strictObject({
    colors: z.strictObject({ light: z.strictObject(colorsLevelShape).optional(), dark: z.strictObject(colorsLevelShape).optional() }).optional(),
    radius: radius.optional(),
    font: widgetFontSchema.optional(),
    variant: widgetVariantSchema.optional(),
    tasu: z.boolean().optional(),
    seal: z.boolean().optional(),
    theme: widgetThemeSchema.optional(),
    logo: z.strictObject({ light: widgetLogoRef.optional(), dark: widgetLogoRef.optional() }).optional(),
  })
  .meta({ id: 'WidgetAppearanceLevel' });
export type WidgetAppearanceLevel = z.infer<typeof widgetAppearanceLevelSchema>;

/**
 * ADR-0163 §1: one level of the brand, the body that replaces the organization's or a product's: the colours and the radius of a widget appearance, with the same
 * formats, with the highlight (ADR-0182 §1) and the category of Tasu (ADR-0185 §1), which no surface replaces. STRICT. A left-out field inherits. The `logo` group is accepted, so a page can send back what it read, and ignored: logos change only through
 * `.../brand/logos/{theme}`.
 */
export const brandOptionsSchema = z
  .strictObject({
    colors: z.strictObject({ light: brandColorOptionsSchema.optional(), dark: brandColorOptionsSchema.optional() }).optional(),
    radius: radius.optional(),
    logo: z.strictObject({ light: widgetLogoRef.optional(), dark: widgetLogoRef.optional() }).optional(),
    tasuCategory: tasuCategorySchema.optional(),
  })
  .transform((parsed): typeof parsed => {
    const { colors, logo, ...options } = parsed;
    const palettes = setEntriesOf({ light: setEntriesOf(colors?.light), dark: setEntriesOf(colors?.dark) });
    return setEntriesOf({ colors: palettes, ...options, logo: setEntriesOf(logo) }) ?? {};
  })
  .meta({ id: 'BrandOptions' });
export type BrandOptions = z.infer<typeof brandOptionsSchema>;

/** ADR-0163 §1: one level of the brand as the API keeps it, already normalised: an option left out is not set at this level and inherits. */
const brandColorsLevel = z.strictObject({ ...colorsLevelShape, highlight: hexColor.optional() });
export const brandLevelSchema = z
  .strictObject({ ...widgetAppearanceLevelSchema.pick({ radius: true, logo: true }).shape, colors: z.strictObject({ light: brandColorsLevel.optional(), dark: brandColorsLevel.optional() }).optional(), tasuCategory: tasuCategorySchema.optional() })
  .meta({ id: 'BrandLevel' });
export type BrandLevel = z.infer<typeof brandLevelSchema>;

/** ADR-0163 §3: the brand with every option decided. */
export const resolvedBrandSchema = z.object(resolvedWidgetAppearanceSchema.pick({ colors: true, radius: true, logo: true, tasuCategory: true }).shape).meta({ id: 'ResolvedBrand' });
export type ResolvedBrand = z.infer<typeof resolvedBrandSchema>;

/** ADR-0107 §20, ADR-0119: the pairs checked on read and on save, foreground on background. */
export const widgetContrastPairSchema = z
  .enum(['ink/surface', 'accentInk/accent', 'accent/surface', 'headerInk/headerBackground', 'ink/statusTint', 'ink/customerTint', 'edge/surface', 'highlight/headerBackground', 'highlightInk/highlight'])
  .meta({ id: 'WidgetContrastPair' });

/** ADR-0107 §20: the colour of a pair the panel offers to change, `colors.<theme>.<role>`. */
export const widgetContrastFieldSchema = z
  .string()
  .regex(/^colors\.(light|dark)\.(ink|accentInk|accent|headerInk|edge|highlight)$/)
  .meta({ id: 'WidgetContrastField' });

/**
 * ADR-0119: one resolved pair below its ratio (4.5 for text, 3 for the edge and the highlight, whose pairs only a brand has: ADR-0182 §1), in one theme. A recommendation: the appearance was saved anyway. The ratio is rounded
 * down to two decimals. `field` names the editable colour of the pair (the edge, the ink, the accent ink, the header ink, the highlight, or the accent for the links) and
 * `suggestion` the closest colour to it, same hue, that reaches the ratio on the other colour of the pair; it fixes this pair only.
 */
export const widgetContrastWarningSchema = z
  .object({
    theme: z.enum(['light', 'dark']),
    pair: widgetContrastPairSchema,
    ratio: z.number().min(1).max(21),
    required: z.number(),
    field: widgetContrastFieldSchema,
    suggestion: hexColor,
  })
  .meta({ id: 'WidgetContrastWarning' });
export type WidgetContrastWarning = z.infer<typeof widgetContrastWarningSchema>;

/** The pairs of the resolved appearance below their ratio, light theme first; empty when every pair passes. */
export const widgetContrastWarningsSchema = z
  .array(widgetContrastWarningSchema)
  .meta({ description: 'ADR-0119: the resolved pairs below their contrast, light theme first; empty when every pair passes. Warnings only: the appearance is saved anyway.' });

/**
 * ADR-0107 §17, §22: a product's widget appearance for the panel: its own options (empty: it inherits everything), the organization's options (so the panel can
 * say «Heredado de la organización» with the value), the appearance resolved product > organization > Tasuke defaults, and the contrast warnings of that
 * appearance (ADR-0119).
 */
export const productWidgetAppearanceSchema = z
  .object({
    options: widgetAppearanceLevelSchema,
    organization: widgetAppearanceLevelSchema,
    brand: brandLevelSchema.meta({ description: "ADR-0163 §3: the product's own brand, which wins over the organization's options." }),
    organizationBrand: brandLevelSchema.meta({ description: "ADR-0163 §3: the organization's brand, which its own options win over." }),
    resolved: resolvedWidgetAppearanceSchema,
    contrastWarnings: widgetContrastWarningsSchema,
  })
  .meta({ id: 'ProductWidgetAppearance' });
export type ProductWidgetAppearance = z.infer<typeof productWidgetAppearanceSchema>;

/** ADR-0119 §4: one product or product group that inherits from the organization and resolves to pairs below their contrast. For a group, `productId` and `productName` are the group's. */
export const productContrastWarningsSchema = z
  .object({ productId: z.string(), productName: z.string(), contrastWarnings: z.array(widgetContrastWarningSchema).min(1) })
  .meta({ id: 'ProductContrastWarnings' });
export type ProductContrastWarnings = z.infer<typeof productContrastWarningsSchema>;

/**
 * ADR-0107 §22, ADR-0119: the organization's widget appearance for the panel: its options, the appearance they resolve to over the Tasuke defaults, the contrast
 * warnings of that appearance, and every product or group whose own options over it leave pairs below their contrast.
 */
export const organizationWidgetAppearanceSchema = z
  .object({
    options: widgetAppearanceLevelSchema,
    brand: brandLevelSchema.meta({ description: "ADR-0163 §3: the organization's brand, which these options win over." }),
    resolved: resolvedWidgetAppearanceSchema,
    contrastWarnings: widgetContrastWarningsSchema,
    productContrastWarnings: z
      .array(productContrastWarningsSchema)
      .meta({ description: 'The products and groups that inherit from the organization and resolve to pairs below their contrast, in the order the store answers them.' }),
  })
  .meta({ id: 'OrganizationWidgetAppearance' });
export type OrganizationWidgetAppearance = z.infer<typeof organizationWidgetAppearanceSchema>;

/**
 * ADR-0163 §1, §3: a product's brand for the panel: its own options (empty: it inherits everything), the organization's, the brand they resolve to over the Tasuke
 * defaults, and the contrast warnings of that brand (ADR-0119). What a surface replaced is not in it.
 */
export const productBrandSchema = z
  .object({ options: brandLevelSchema, organization: brandLevelSchema, resolved: resolvedBrandSchema, contrastWarnings: widgetContrastWarningsSchema })
  .meta({ id: 'ProductBrand' });
export type ProductBrand = z.infer<typeof productBrandSchema>;

/** ADR-0163 §1, §4: the organization's brand for the panel, with every product or group whose widget is left below its contrast. */
export const organizationBrandSchema = z
  .object({
    options: brandLevelSchema,
    resolved: resolvedBrandSchema,
    contrastWarnings: widgetContrastWarningsSchema,
    productContrastWarnings: z
      .array(productContrastWarningsSchema)
      .meta({ description: 'The products and groups whose widget resolves to pairs below their contrast, in the order the store answers them.' }),
  })
  .meta({ id: 'OrganizationBrand' });
export type OrganizationBrand = z.infer<typeof organizationBrandSchema>;

/** ADR-0163 §4: which options of the brand changed, for the audit trail: never their values. */
export const brandOptionSchema = z.enum(['colors', 'radius', 'logo', 'tasuCategory']);
