/**
 * S9: where the SPA is, for it to decide what to show. Public (nobody is signed in yet). Single mode: `SINGLE`, today's panel. Hosted: the organization of this subdomain (its
 * slug and name), or the base domain with its address, for the form that sends a person to `<slug>.<base>/login`. A refused host never gets here: `00.organization` answers its
 * 404 or 503, with the base address so the page can link to the form.
 */
export default defineEventHandler((event) => {
  const panel = panelContextOf(event);
  if (panel.mode === 'SINGLE') return { mode: 'SINGLE' as const };
  if (panel.host === 'ORGANIZATION') return { mode: 'HOSTED' as const, kind: 'ORGANIZATION' as const, slug: panel.organization.slug, name: panel.organization.name };
  if (panel.host === 'BASE') return { mode: 'HOSTED' as const, kind: 'BASE' as const, baseUrl: panel.base.origin };
  throw createError({ statusCode: panel.status, data: { code: panel.code, baseUrl: panel.base.origin } });
});
