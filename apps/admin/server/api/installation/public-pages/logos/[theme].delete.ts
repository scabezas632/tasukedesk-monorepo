/** Takes the logo of one theme off the public pages of the organization (`DELETE /v1/installation/public-pages/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler((event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.organizationPublicPagesRemoveLogo(theme, options));
});
