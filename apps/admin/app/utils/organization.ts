import { problemCode } from './problem';

/**
 * S9: what the SPA shows before anything else, from the BFF's answer about where it is (`GET /api/organization`): the panel (single mode, or an organization's subdomain), the
 * base domain's form, or the page that says the organization was not found or cannot be checked now. Any other failure of that question shows the panel: the BFF still guards
 * every route, and single mode must never depend on it.
 */
export type PanelScreen =
  | { readonly kind: 'APP' }
  | { readonly kind: 'BASE'; readonly baseUrl: string }
  | { readonly kind: 'NOT_FOUND'; readonly baseUrl: string | undefined }
  | { readonly kind: 'UNAVAILABLE' };

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);

export function panelScreen(answer: unknown, error: unknown): PanelScreen {
  if (error !== undefined && error !== null) {
    const code = problemCode(error);
    const baseUrl = record(record(record(error)?.data)?.data)?.baseUrl;
    if (code === 'ORGANIZATION_NOT_FOUND') return { kind: 'NOT_FOUND', baseUrl: typeof baseUrl === 'string' ? baseUrl : undefined };
    if (code === 'ORGANIZATION_UNAVAILABLE') return { kind: 'UNAVAILABLE' };
    return { kind: 'APP' };
  }
  const body = record(answer);
  if (body?.kind === 'BASE' && typeof body.baseUrl === 'string') return { kind: 'BASE', baseUrl: body.baseUrl };
  return { kind: 'APP' };
}

/** A lowercase DNS label, as an organization's slug is; `xn--` labels are not slugs. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Q16: where the base domain's form sends a person: `<slug>.<base>/login`. They may type the slug or the whole address of their organization; anything that is not one
 * organization under this base is refused (`undefined`). The form never asks the BFF whether the organization exists: the subdomain answers that, as for anyone.
 */
export function organizationLoginUrl(baseUrl: string, input: string): string | undefined {
  const base = new URL(baseUrl);
  let text = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/(login)?$/, '');
  const suffix = `.${base.host}`;
  if (text.endsWith(suffix)) text = text.slice(0, -suffix.length);
  if (!SLUG.test(text) || text.slice(2, 4) === '--') return undefined;
  return `${base.protocol}//${text}.${base.host}/login`;
}
