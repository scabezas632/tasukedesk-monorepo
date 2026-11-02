import { LitElement } from 'lit';
import type { PropertyDeclarations, PropertyValues } from 'lit';
import { widgetApiFor } from '../api/widget-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { GetToken } from '../api/token-source.js';
import { resolveLocale, translate } from '../i18n/translate.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';

/** Properties that decide which API, product and customer an element talks to. */
const CONNECTION = ['apiUrl', 'productKey', 'getToken'] as const;

/**
 * What every Tasuke element shares: the connection (`api-url`, `product-key` and the host's `getToken` property), the language
 * (`lang`, Spanish by default), the brand layer (`brand="off"` removes Tasu and the seal) and the theme (`theme`, read by the CSS). Elements are configured in any
 * order: `configured()` runs once the connection is complete, and again whenever it changes.
 */
export abstract class TasukeElement extends LitElement {
  static override styles = [theme];

  static override properties: PropertyDeclarations = {
    apiUrl: { attribute: 'api-url' },
    productKey: { attribute: 'product-key' },
    getToken: { attribute: false },
    locale: { attribute: 'lang' },
    brand: {},
    theme: { reflect: true },
  };

  /** Origin of the Tasuke Desk API (attribute `api-url`). */
  declare apiUrl: string | undefined;
  /** The product the customer talks to (attribute `product-key`). */
  declare productKey: string | undefined;
  /** Returns the customer's token, signed by the product (ADR-0023). Set it as a property: a function is not an attribute. */
  declare getToken: GetToken | undefined;
  /** `lang` attribute as read by the widget: `en…` is English, anything else Spanish. */
  declare locale: string | undefined;
  /** `off` removes the Tasuke brand layer (Tasu in empty and error states, the solved seal). */
  declare brand: string | undefined;
  /** `dark`, `auto` (follows the system) or `light`; absent or anything else is light. Reflected, because the CSS alone decides from the attribute (ADR-0097). */
  declare theme: string | undefined;

  private connectedApi: WidgetApi | undefined;

  /** The client of the current connection, or `undefined` while the host has not given all of it. */
  get api(): WidgetApi | undefined {
    return this.connectedApi;
  }

  get language(): Locale {
    return resolveLocale(this.locale);
  }

  get brandOn(): boolean {
    return this.brand?.trim().toLowerCase() !== 'off';
  }

  t(key: MessageKey, params?: Readonly<Record<string, string>>): string {
    return translate(this.language, key, params);
  }

  /** Runs when the connection becomes complete or changes: load data here. */
  protected configured(): void {}

  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (!CONNECTION.some((name) => changed.has(name))) return;
    const apiUrl = this.apiUrl?.trim();
    const productKey = this.productKey?.trim();
    const next = apiUrl && productKey && this.getToken ? widgetApiFor({ apiUrl, productKey, getToken: this.getToken }) : undefined;
    if (next === this.connectedApi) return;
    this.connectedApi = next;
    if (next !== undefined) this.configured();
  }

  /** Dispatches a `tasuke:*` event the host can listen to on the document: it bubbles and crosses shadow roots. */
  protected emit<T>(name: `tasuke:${string}`, detail: T): void {
    this.dispatchEvent(new CustomEvent<T>(name, { detail, bubbles: true, composed: true }));
  }
}
