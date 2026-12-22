/** Uploads the logo of one theme of the brand of the organization (`PUT /v1/installation/brand/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler(async (event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  const file = await readLogoUpload(event);
  return callApi(event, (client, options) => client.organizationBrandUploadLogo(theme, { file }, options));
});
