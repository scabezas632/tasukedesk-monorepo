import { TasukeApiError } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { createOrganizationLookup } from './organization-lookup';
import type { FoundOrganization } from './organization-lookup';
import { parsePanelBaseUrl } from './panel-tenancy';

/** How long the API has to answer the organization lookup before the panel answers 503. */
const ORGANIZATION_LOOKUP_TIMEOUT_MS = 3000;

/**
 * What the panel serves on this request (S9), decided once by `00.organization` before anything else runs:
 * - `SINGLE`: no `NUXT_PANEL_BASE_URL`, today's panel.
 * - `HOSTED` on an organization's subdomain: the organization the API knows, and its origin rebuilt from the configuration.
 * - `HOSTED` on the base domain: only the form that sends a person to their organization's address.
 * - `HOSTED` elsewhere (`REFUSED`): an unknown, reserved or suspended organization (404) or an API that could not say (503); nothing but the page that says so.
 */
export type PanelContext =
  | { readonly mode: 'SINGLE' }
  | { readonly mode: 'HOSTED'; readonly base: URL; readonly host: 'ORGANIZATION'; readonly organization: FoundOrganization; readonly origin: string }
  | { readonly mode: 'HOSTED'; readonly base: URL; readonly host: 'BASE' }
  | { readonly mode: 'HOSTED'; readonly base: URL; readonly host: 'REFUSED'; readonly status: 404 | 503; readonly code: 'ORGANIZATION_NOT_FOUND' | 'ORGANIZATION_UNAVAILABLE' };

declare module 'h3' {
  interface H3EventContext {
    panel?: PanelContext;
  }
}

/** `NUXT_PANEL_BASE_URL`, parsed (validated at boot by the `panel-address` plugin). */
export const panelBaseUrl = (event: H3Event): URL | undefined => parsePanelBaseUrl(useRuntimeConfig(event).panelBaseUrl);

/** The context `00.organization` set; a request it did not see (none in practice) is single mode only when no base URL is configured, and refused otherwise (fail closed). */
export function panelContextOf(event: H3Event): PanelContext {
  const set = event.context.panel;
  if (set !== undefined) return set;
  const base = panelBaseUrl(event);
  return base === undefined ? { mode: 'SINGLE' } : { mode: 'HOSTED', base, host: 'REFUSED', status: 404, code: 'ORGANIZATION_NOT_FOUND' };
}

/** One per process: the API's public lookup (`GET /v1/tenants/by-slug/{slug}`) behind a bounded cache (60 s found, 10 s not found; an API that cannot answer is not cached). */
export const lookUpOrganization = createOrganizationLookup({
  find: async (slug) => {
    try {
      const { slug: found, name } = await sessionClient().tenantsBySlug(slug, { signal: AbortSignal.timeout(ORGANIZATION_LOOKUP_TIMEOUT_MS) });
      return { slug: found, name };
    } catch (error) {
      if (error instanceof TasukeApiError && error.status === 404) return undefined;
      throw error;
    }
  },
  now: () => Date.now(),
});
