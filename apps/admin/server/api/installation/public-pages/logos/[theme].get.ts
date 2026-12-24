/** The logo of one theme of the public pages of the organization (`GET /v1/installation/public-pages/logos/{theme}`, ADR-0163 §4), for the preview of the «Páginas públicas» page. */
export default defineEventHandler(async (event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  return sendImage(event, await callApi(event, (client, options) => client.organizationPublicPagesReadLogo(theme, options)));
});
