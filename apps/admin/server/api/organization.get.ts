import { oidcCallbackUrl as oidcCallbackUrlOf } from '../utils/login-flow';

/**
 * S9: where the SPA is, for it to decide what to show. Public (nobody is signed in yet). Single mode: `SINGLE`, today's panel. Hosted: the organization of this subdomain (its
 * slug and name) with the return address of its code flow, or the base domain with its address, for the form that sends a person to `<slug>.<base>/login`. A refused host never gets here: `00.organization` answers its
 * 404 or 503, with the base address so the page can link to the form.
 */
export default defineEventHandler((event) => {
  const panel = panelContextOf(event);
  // The return address of the code flow on this panel, for the identity providers page (what an organization registers at its provider): from the server, never the browser's URL.
  const oidcCallbackUrl = oidcCallbackUrlOf(panelOrigin(event));
  // ADR-0103 §9: the organization's MCP address (its address plus `/v1/mcp`), for «Asistentes de IA» to share; from the same known origin, never the browser's URL.
  const mcpUrl = `${panelOrigin(event)}/v1/mcp`;
  if (panel.mode === 'SINGLE') return { mode: 'SINGLE' as const, oidcCallbackUrl, mcpUrl };
  if (panel.host === 'ORGANIZATION') return { mode: 'HOSTED' as const, kind: 'ORGANIZATION' as const, slug: panel.organization.slug, name: panel.organization.name, oidcCallbackUrl, mcpUrl };
  if (panel.host === 'BASE') return { mode: 'HOSTED' as const, kind: 'BASE' as const, baseUrl: panel.base.origin };
  throw createError({ statusCode: panel.status, data: { code: panel.code, baseUrl: panel.base.origin } });
});
