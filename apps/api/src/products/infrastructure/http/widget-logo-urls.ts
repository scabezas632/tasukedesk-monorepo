import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';

/** Where the API is reached from outside when `API_PUBLIC_URL` (and `PUBLIC_URL`) is unset: local development, as the satisfaction survey link does. */
export const LOCAL_API_URL = 'http://localhost:3000';

/**
 * The public URL of a widget logo (ADR-0107 §21): absolute, on the API's public URL (`API_PUBLIC_URL`, F65), the way the API builds its other public links (the
 * satisfaction survey): the widget runs on its host's page, where a root-relative path would name the host. The product resolves the organization; the reference
 * is the content hash, so the URL changes with the logo.
 */
export class WidgetLogoUrls {
  private readonly base: string;

  constructor(publicUrl: string | undefined) {
    this.base = (publicUrl ?? LOCAL_API_URL).replace(/\/+$/, '');
  }

  urlOf(productId: string, ref: WidgetLogoRef | null): string | null {
    return ref === null ? null : `${this.base}/v1/widget/logos/${encodeURIComponent(productId)}/${encodeURIComponent(ref)}`;
  }
}
