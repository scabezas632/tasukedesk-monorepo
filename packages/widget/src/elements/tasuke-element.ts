import { LitElement } from 'lit';
import type { CSSResultGroup, CSSResultOrNative, PropertyDeclarations, PropertyValues } from 'lit';
import type { ArticleLanguage, WidgetFont, WidgetVariant } from '@tasuke/sdk';
import { TASU_ART, TASU_FILES } from '../brand/tasu-art.js';
import type { TasuPose } from '../brand/tasu-art.js';
import { readAppearance, watchAppearance } from '../api/appearance.js';
import type { WidgetAppearance } from '../api/appearance.js';
import { widgetApiFor } from '../api/widget-api.js';
import type { WidgetApi, WidgetKey } from '../api/widget-api.js';
import type { GetToken } from '../api/token-source.js';
import { browserLanguage, resolveLocale, translate } from '../i18n/translate.js';
import { articleLanguageKey, followArticleLanguage, readingLanguageOf } from './reading-language.js';
import { followTextSize, textSizeOf } from './text-size.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { appearanceCss, applyAppearanceCss, fontCss } from '../theme/appearance-sheet.js';
import { registerBrandFont } from '../theme/brand-font.js';
import { scaledText, textSizeCss } from '../theme/scaled-text.js';
import { theme } from '../theme/theme.js';

/** Properties that decide which API, product and customer an element talks to. */
const CONNECTION = ['apiUrl', 'productKey', 'groupKey', 'getToken'] as const;

/** An attribute that turns a piece on or off: `off` is off, any other value given is on, and absent leaves it to the product. */
function switchOf(attribute: string | undefined): boolean | undefined {
  if (attribute === undefined || attribute === null) return undefined;
  return attribute.trim().toLowerCase() !== 'off';
}

/** What the host's keys say (ADR-0116 §2): one product or one group, nothing yet, or both, which is a configuration error that sends nothing. */
type Keys = { readonly kind: 'none' } | { readonly kind: 'conflict' } | { readonly kind: 'key'; readonly key: WidgetKey; readonly id: string };

function keysOf(productKey: string | undefined, groupKey: string | undefined): Keys {
  const product = productKey?.trim();
  const group = groupKey?.trim();
  if (product && group) return { kind: 'conflict' };
  if (product) return { kind: 'key', key: { productKey: product }, id: product };
  if (group) return { kind: 'key', key: { groupKey: group }, id: `group:${group}` };
  return { kind: 'none' };
}

function choiceOf<T extends string>(options: readonly T[], attribute: string | undefined): T | undefined {
  const value = attribute?.trim().toLowerCase();
  return (options as readonly string[]).includes(value ?? '') ? (value as T) : undefined;
}

/**
 * What every Tasuke element shares: the connection (`api-url`, `product-key` or, for a product group, `group-key` (ADR-0116 §2: never both, which is a
 * configuration error that sends nothing), and the host's `getToken` property), the language
 * (`lang`, else the browser's), the brand layer (`brand="off"` removes Tasu, the seal and the Tasuke mark; `tasu="off"` and `seal="off"` remove one each), the
 * theme (`theme`, read by the CSS), and the product's appearance (ADR-0107 point 18), read with `api-url` and `product-key` alone, before any token, and
 * written into the shadow root as the layer between the host's `--tasuke-*` and the defaults. An explicit attribute (`theme`, `tasu`, `seal`, `variant`,
 * `font`) wins over the product's value (point 19). Its text is drawn at the size the customer chose in this browser (ADR-0175). Elements are configured in any order: `configured()` runs once the connection is complete, and again
 * whenever it changes.
 */
export abstract class TasukeElement extends LitElement {
  static override styles = [theme];

  protected static override finalizeStyles(styles?: CSSResultGroup): CSSResultOrNative[] {
    return super.finalizeStyles(styles).map(scaledText);
  }

  static override properties: PropertyDeclarations = {
    apiUrl: { attribute: 'api-url' },
    productKey: { attribute: 'product-key' },
    groupKey: { attribute: 'group-key' },
    getToken: { attribute: false },
    locale: { attribute: 'lang' },
    brand: {},
    tasu: {},
    seal: {},
    variant: {},
    font: {},
    theme: { reflect: true },
    appearance: { state: true },
  };

  /** Origin of the Tasuke Desk API (attribute `api-url`). */
  declare apiUrl: string | undefined;
  /** The product the customer talks to (attribute `product-key`). */
  declare productKey: string | undefined;
  /** The product group the customer talks to (attribute `group-key`, ADR-0116 §2), in place of `product-key`. */
  declare groupKey: string | undefined;
  /** Returns the customer's token, signed by the product (ADR-0023). Set it as a property: a function is not an attribute. */
  declare getToken: GetToken | undefined;
  /** `lang` attribute as read by the widget: `en…` is English, anything else Spanish; absent, the browser's first language decides. */
  declare locale: string | undefined;
  /** `off` removes the Tasuke brand layer (Tasu in empty and error states, the solved seal, the Tasuke mark), whatever `tasu` and `seal` say. */
  declare brand: string | undefined;
  /** `off` removes Tasu from the empty and error states; absent, the product decides (ADR-0107 point 15). */
  declare tasu: string | undefined;
  /** `off` removes the solved seal; absent, the product decides. The status still says «Resuelto» in words. */
  declare seal: string | undefined;
  /** `case` or `chat` (ADR-0107 point 16); absent or unknown, the product decides. */
  declare variant: string | undefined;
  /** `brand` or `host` (ADR-0107 point 15); absent or unknown, the product decides. */
  declare font: string | undefined;
  /**
   * `dark`, `auto` (follows the system) or `light`; absent, the product's theme, and anything else is light. Reflected, because the CSS alone decides from the
   * attribute (ADR-0097).
   */
  declare theme: string | undefined;
  /** The resolved appearance of the product, once known (from this page, an earlier visit, or the read). */
  declare protected appearance: WidgetAppearance | undefined;

  /** The bundled face was asked for in this mount: a face the document refused is asked for again on a later mount, never on every render. */
  private brandFontAsked = false;
  private connectedApi: WidgetApi | undefined;
  private appearanceKey: string | undefined;
  private stopWatching: (() => void) | undefined;
  private stopFollowing: (() => void) | undefined;
  /** The size of the text its sheet was last written with. */
  private drawnTextSize = 100;
  /** The reading language at the last update. */
  private seenReading: ArticleLanguage | undefined;

  /** The client of the current connection, or `undefined` while the host has not given all of it. */
  get api(): WidgetApi | undefined {
    return this.connectedApi;
  }

  /** The element talks for a product group (ADR-0116): it offers aliases, not the product's topics. */
  get forGroup(): boolean {
    const keys = keysOf(this.productKey, this.groupKey);
    return keys.kind === 'key' && keys.key.groupKey !== undefined;
  }

  /** The copy for an element that cannot talk to the API: a product key and a group key together, or a connection the host has not completed. */
  get configError(): MessageKey {
    return keysOf(this.productKey, this.groupKey).kind === 'conflict' ? 'errors.CONFLICTING_KEYS' : 'errors.CONFIG';
  }

  get language(): Locale {
    return resolveLocale(this.locale?.trim() ? this.locale : browserLanguage());
  }

  /** The key the customer's choice of article language is kept under (ADR-0172 §2). */
  get articleLanguageKey(): string | undefined {
    return articleLanguageKey(this.productKey, this.groupKey);
  }

  /** The language the customer reads articles in, which is not always that of the interface (ADR-0172 §2). */
  get readingLanguage(): ArticleLanguage {
    return readingLanguageOf(this.articleLanguageKey, this.locale);
  }

  get brandOn(): boolean {
    return this.brand?.trim().toLowerCase() !== 'off';
  }

  /** Tasu in the empty and error states: the brand layer on, and `tasu` (or, without it, the product) not off. */
  get tasuOn(): boolean {
    return this.brandOn && (switchOf(this.tasu) ?? this.appearance?.tasu ?? true);
  }

  /** Where the image of Tasu for a moment is (ADR-0185 §4): the widget carries those of General, and the API serves those of the category the brand chose. */
  tasuImage(pose: TasuPose): string {
    const category = this.appearance?.tasuCategory ?? 'general';
    const apiUrl = this.apiUrl?.trim().replace(/\/+$/, '');
    return category === 'general' || !apiUrl ? TASU_ART[pose] : `${apiUrl}/v1/widget/tasu/${category}/${TASU_FILES[pose]}.webp`;
  }

  /** The seal of a solved request: the brand layer on, and `seal` (or, without it, the product) not off. */
  get sealOn(): boolean {
    return this.brandOn && (switchOf(this.seal) ?? this.appearance?.seal ?? true);
  }

  /** The variant to draw (ADR-0107 point 16): the attribute, then the product, then `case`. */
  get variantOf(): WidgetVariant {
    return choiceOf(['case', 'chat'] as const, this.variant) ?? this.appearance?.variant ?? 'case';
  }

  /** The typeface to write in (ADR-0107 point 1): the attribute, then the product, then `brand` (the bundled face); `host` inherits the page's font. */
  get fontOf(): WidgetFont {
    return choiceOf(['brand', 'host'] as const, this.font) ?? this.appearance?.font ?? 'brand';
  }

  /** The product's header logo per theme, a missing one being the other (ADR-0107 point 21); `undefined` without a logo. */
  get logo(): { readonly light: string; readonly dark: string } | undefined {
    const light = this.appearance?.logo.light ?? null;
    const dark = this.appearance?.logo.dark ?? light;
    if (dark === null) return undefined;
    return { light: light ?? dark, dark };
  }

  /** The product's name, when the API sends it (ADR-0107 point 21): the text of its logo, and the header's mark when there is neither logo nor brand layer. */
  get productName(): string | undefined {
    return this.appearance?.productName;
  }

  t(key: MessageKey, params?: Readonly<Record<string, string>>): string {
    return translate(this.language, key, params);
  }

  /** Runs when the reading language changes under the same connection: what was read in the old one is read again. */
  protected readingChanged(): void {}

  /** Runs when the connection becomes complete or changes: load data here. */
  protected configured(): void {}

  override connectedCallback(): void {
    super.connectedCallback();
    this.brandFontAsked = false;
    const stops = [followArticleLanguage, followTextSize].map((follow) => follow(() => this.requestUpdate()));
    this.stopFollowing = () => stops.forEach((stop) => stop());
    if (this.hasUpdated && textSizeOf() !== this.drawnTextSize) this.requestUpdate(); // chosen while it was out of the page
    if (this.hasUpdated) this.watchAppearance(); // back in the page: the first update watches otherwise
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.appearanceKey = undefined;
    this.stopFollowing?.();
    this.stopFollowing = undefined;
  }

  /** Follows the appearance of the current product: the one known at once (no flash of the defaults), then whatever the read brings. */
  private watchAppearance(): void {
    const apiUrl = this.apiUrl?.trim();
    const keys = keysOf(this.productKey, this.groupKey);
    const source = apiUrl && keys.kind === 'key' ? { apiUrl, ...keys.key } : undefined;
    const key = source === undefined || keys.kind !== 'key' ? undefined : `${source.apiUrl}|${keys.id}`;
    if (key === this.appearanceKey) return;
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.appearanceKey = key;
    this.appearance = source === undefined ? undefined : readAppearance(source);
    if (source !== undefined) this.stopWatching = watchAppearance(source, (appearance) => (this.appearance = appearance));
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (changed.has('apiUrl') || changed.has('productKey') || changed.has('groupKey')) this.watchAppearance();
    const [seen, reading, last] = [this.seenReading, this.readingLanguage, this.connectedApi];
    this.seenReading = reading;
    this.connect(changed);
    if (seen !== undefined && seen !== reading && last !== undefined && last === this.connectedApi) this.readingChanged();
  }

  private connect(changed: PropertyValues<this>): void {
    if (!CONNECTION.some((name) => changed.has(name))) return;
    const apiUrl = this.apiUrl?.trim();
    const keys = keysOf(this.productKey, this.groupKey);
    const next = apiUrl && keys.kind === 'key' && this.getToken ? widgetApiFor({ apiUrl, ...keys.key, getToken: this.getToken }) : undefined;
    if (next === this.connectedApi) return;
    this.connectedApi = next;
    if (next !== undefined) this.configured();
  }

  /**
   * Writes the element's sheet when the product, the font or the size of the text changes: the product's appearance, then the font rule (`fontCss`) and the size
   * (`textSizeCss`), after the theme. The bundled face
   * is registered only when this element writes in it, and once it knows its product: a host that sets `font="host"` in the same script as `api-url` and
   * `product-key`, but after the element was defined, never makes the page decode a face it does not use.
   */
  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    const font = this.fontOf;
    if (font === 'brand' && this.appearanceKey !== undefined && !this.brandFontAsked) {
      this.brandFontAsked = true;
      registerBrandFont();
    }
    const textSize = textSizeOf();
    if (!(changed as PropertyValues).has('appearance') && !changed.has('font') && textSize === this.drawnTextSize) return; // `appearance` is protected: not a key of `this` from outside
    if (!(this.renderRoot instanceof ShadowRoot)) return;
    this.drawnTextSize = textSize;
    const css = [this.appearance === undefined ? '' : appearanceCss(this.appearance), fontCss(font), textSizeCss(textSize)].filter((rule) => rule !== '').join('\n');
    applyAppearanceCss(this.renderRoot, css === '' ? undefined : css);
  }

  /** Dispatches a `tasuke:*` event the host can listen to on the document: it bubbles and crosses shadow roots. */
  protected emit<T>(name: `tasuke:${string}`, detail: T): void {
    this.dispatchEvent(new CustomEvent<T>(name, { detail, bubbles: true, composed: true }));
  }
}
