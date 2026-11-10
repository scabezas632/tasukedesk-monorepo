import { z } from 'zod';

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
 * pairs (422 `INVALID_WIDGET_APPEARANCE` for the shape).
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
