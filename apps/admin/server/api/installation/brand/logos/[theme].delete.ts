/** Takes the logo of one theme off the brand of the organization (`DELETE /v1/installation/brand/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler((event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.organizationBrandRemoveLogo(theme, options));
});
