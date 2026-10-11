import { OrganizationUnavailableError } from '../utils/organization-lookup';
import { organizationOrigin, parsePanelHost } from '../utils/panel-tenancy';
import type { PanelContext } from '../utils/panel-context';

/** What answers on the base domain and on a refused host: the SPA's question about where it is, and nuxt-auth-utils' session report (there is none: cookies are per host). */
const OPEN_EVERYWHERE = new Set(['/api/organization', '/api/_auth/session']);

/**
 * S9, before every other middleware: which organization this request is for, from the `Host` header only (never `X-Forwarded-Host`; the proxy must preserve `Host`, docs/09).
 * Single mode (no `NUXT_PANEL_BASE_URL`) changes nothing. On an organization's subdomain the organization must be one the API knows (`lookUpOrganization`); an unknown, reserved
 * or suspended one is a 404, an API that cannot say a 503, and in both cases no sign-in call is ever made. On the base domain and on a refused host only `OPEN_EVERYWHERE`
 * answers among the BFF's routes: any other `/api/**` or server route is that 404 or 503 as Problem Details, and a page is the SPA shell with that status (the SPA shows the form
 * or the page that says why).
 */
export default defineEventHandler(async (event) => {
  const base = panelBaseUrl(event);
  if (base === undefined) {
    event.context.panel = { mode: 'SINGLE' };
    return;
  }
  const host = parsePanelHost(getRequestHeader(event, 'host'), base);
  let panel: PanelContext;
  if (host.kind === 'ORGANIZATION') {
    try {
      const organization = await lookUpOrganization(host.slug);
      panel =
        organization === undefined
          ? { mode: 'HOSTED', base, host: 'REFUSED', status: 404, code: 'ORGANIZATION_NOT_FOUND' }
          : { mode: 'HOSTED', base, host: 'ORGANIZATION', organization, origin: organizationOrigin(base, host.slug) };
    } catch (error) {
      if (!(error instanceof OrganizationUnavailableError)) throw error;
      console.warn(`organization_lookup_unavailable cause=${error.cause}`); // never the slug: it is the visitor's text; the cause is a constant word (F83b)
      panel = { mode: 'HOSTED', base, host: 'REFUSED', status: 503, code: 'ORGANIZATION_UNAVAILABLE' };
    }
  } else if (host.kind === 'BASE') {
    panel = { mode: 'HOSTED', base, host: 'BASE' };
  } else {
    panel = { mode: 'HOSTED', base, host: 'REFUSED', status: 404, code: 'ORGANIZATION_NOT_FOUND' };
  }
  event.context.panel = panel;
  if (panel.host === 'ORGANIZATION') return;

  const { pathname } = getRequestURL(event);
  if (OPEN_EVERYWHERE.has(pathname)) return;
  const status = panel.host === 'REFUSED' ? panel.status : 404;
  const code = panel.host === 'REFUSED' ? panel.code : 'ORGANIZATION_NOT_FOUND';
  if (pathname.startsWith('/api/') || pathname.startsWith('/auth/')) throw createError({ statusCode: status, data: { code } });
  // A page (not an asset the shell loads): the shell, with the status of what the SPA will say.
  if (panel.host === 'REFUSED' && (getRequestHeader(event, 'accept') ?? '').includes('text/html')) setResponseStatus(event, status);
});
