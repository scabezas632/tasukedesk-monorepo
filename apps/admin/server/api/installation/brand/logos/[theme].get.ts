/** The logo of one theme of the brand of the organization (`GET /v1/installation/brand/logos/{theme}`, ADR-0163 §4), for the preview of the «Marca» page. */
export default defineEventHandler(async (event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  return sendImage(event, await callApi(event, (client, options) => client.organizationBrandReadLogo(theme, options)));
});
