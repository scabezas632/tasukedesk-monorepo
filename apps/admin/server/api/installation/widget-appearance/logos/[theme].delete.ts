/** Takes the logo of one theme off the organization's widget (`DELETE /v1/installation/widget-appearance/logos/{theme}`, ADR-0107 §21, §22); answers the new view. */
export default defineEventHandler((event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  return callApi(event, (client, options) => client.organizationWidgetAppearanceRemoveLogo(theme, options));
});
