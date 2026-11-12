import { z } from 'zod';
import { problemDetailsSchema } from './problem-details.js';

/** ADR-0107 §15: `#rrggbb` only; the API stores it in lower case. */
const hexColorInput = z.string().regex(/^#[0-9a-fA-F]{6}$/).toLowerCase();
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/);

/** ADR-0107 §21: an opaque reference to an uploaded logo, safe in a URL path segment. */
const widgetLogoRef = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const widgetFontSchema = z.enum(['brand', 'host']).meta({ id: 'WidgetFont' });
export type WidgetFont = z.infer<typeof widgetFontSchema>;

export const widgetVariantSchema = z.enum(['case', 'chat']).meta({ id: 'WidgetVariant' });
export type WidgetVariant = z.infer<typeof widgetVariantSchema>;

/** ADR-0097: the theme the widget starts in; `auto` follows the visitor's system. */
export const widgetThemeSchema = z.enum(['light', 'dark', 'auto']).meta({ id: 'WidgetTheme' });
export type WidgetTheme = z.infer<typeof widgetThemeSchema>;

export const MAX_WIDGET_RADIUS = 24;
const radius = z.number().int().min(0).max(MAX_WIDGET_RADIUS);

function colorsShape<T extends z.ZodType>(color: T) {
  return { accent: color, accentInk: color, ink: color, surface: color, edge: color, headerBackground: color, headerInk: color };
}

const widgetColorOptionsSchema = z.strictObject(colorsShape(hexColorInput.optional())).meta({ id: 'WidgetColorOptions' });

const resolvedWidgetColorsSchema = z.object(colorsShape(hexColor)).meta({ id: 'ResolvedWidgetColors' });

/** The entries of a group that are set; `undefined` when none is, so an empty group sets nothing (the API's parser drops it the same way). */
function setEntriesOf<T extends object>(group: T | undefined): T | undefined {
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

/**
 * One level of the widget appearance as the API keeps it (ADR-0107 §22): what a GET answers for the organization's or a product's own options. The same fields
 * as the PUT body, already normalised (lower-case colours, no empty group), without a transform: an option left out is not set at this level and inherits.
 */
export const widgetAppearanceLevelSchema = z
  .strictObject({
    colors: z.strictObject({ light: z.strictObject(colorsShape(hexColor.optional())).optional(), dark: z.strictObject(colorsShape(hexColor.optional())).optional() }).optional(),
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
 * ADR-0107 §17, §22: a product's widget appearance for the panel: its own options (empty: it inherits everything), the organization's options (so the panel can
 * say «Heredado de la organización» with the value) and the appearance resolved product > organization > Tasuke defaults.
 */
export const productWidgetAppearanceSchema = z
  .object({ options: widgetAppearanceLevelSchema, organization: widgetAppearanceLevelSchema, resolved: resolvedWidgetAppearanceSchema })
  .meta({ id: 'ProductWidgetAppearance' });
export type ProductWidgetAppearance = z.infer<typeof productWidgetAppearanceSchema>;

/** ADR-0107 §22: the organization's widget appearance for the panel: its options and the appearance they resolve to over the Tasuke defaults. */
export const organizationWidgetAppearanceSchema = z
  .object({ options: widgetAppearanceLevelSchema, resolved: resolvedWidgetAppearanceSchema })
  .meta({ id: 'OrganizationWidgetAppearance' });
export type OrganizationWidgetAppearance = z.infer<typeof organizationWidgetAppearanceSchema>;

/** ADR-0107 §20: the pairs checked on save, foreground on background. */
export const widgetContrastPairSchema = z.enum(['ink/surface', 'accentInk/accent', 'accent/surface', 'headerInk/headerBackground', 'ink/statusTint', 'edge/surface']).meta({ id: 'WidgetContrastPair' });

/** ADR-0107 §20: the colour of a pair the panel offers to change, `colors.<theme>.<role>`. */
export const widgetContrastFieldSchema = z
  .string()
  .regex(/^colors\.(light|dark)\.(ink|accentInk|accent|headerInk|edge)$/)
  .meta({ id: 'WidgetContrastField' });

/**
 * One resolved pair that misses its ratio (4.5 for text, 3 for the edge), in one theme. The ratio is rounded down to two decimals. `field` names the editable colour
 * of the pair (the edge, the ink, the accent ink, the header ink, or the accent for the links) and `suggestion` the closest colour to it, same hue, that reaches the
 * ratio on the other colour of the pair; it fixes this pair only.
 */
export const widgetContrastViolationSchema = z
  .object({
    theme: z.enum(['light', 'dark']),
    pair: widgetContrastPairSchema,
    ratio: z.number().min(1).max(21),
    required: z.number(),
    field: widgetContrastFieldSchema,
    suggestion: hexColor,
  })
  .meta({ id: 'WidgetContrastViolation' });
export type WidgetContrastViolation = z.infer<typeof widgetContrastViolationSchema>;

/** 422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` (ADR-0107 §20): the saved appearance, resolved, has pairs below their ratio; nothing was saved. */
export const widgetAppearanceContrastProblemSchema = problemDetailsSchema
  .extend({ code: z.literal('WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT'), violations: z.array(widgetContrastViolationSchema).min(1) })
  .meta({ id: 'WidgetAppearanceContrastProblem' });
export type WidgetAppearanceContrastProblem = z.infer<typeof widgetAppearanceContrastProblemSchema>;

/** 422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS` (ADR-0107 §22): the organization's appearance would leave these inheriting products without contrast; nothing was saved. */
export const widgetAppearanceBreaksProductsProblemSchema = problemDetailsSchema
  .extend({
    code: z.literal('WIDGET_APPEARANCE_BREAKS_PRODUCTS'),
    products: z.array(z.object({ productId: z.string(), productName: z.string(), violations: z.array(widgetContrastViolationSchema).min(1) })).min(1),
  })
  .meta({ id: 'WidgetAppearanceBreaksProductsProblem' });
export type WidgetAppearanceBreaksProductsProblem = z.infer<typeof widgetAppearanceBreaksProductsProblemSchema>;
