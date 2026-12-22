/** Uploads the logo of one theme of the public pages of the organization (`PUT /v1/installation/public-pages/logos/{theme}`, ADR-0163 §4); answers the new view. */
export default defineEventHandler(async (event) => {
  const { theme } = parseShape(organizationWidgetLogoParams, getRouterParams(event));
  const file = await readLogoUpload(event);
  return callApi(event, (client, options) => client.organizationPublicPagesUploadLogo(theme, { file }, options));
});
