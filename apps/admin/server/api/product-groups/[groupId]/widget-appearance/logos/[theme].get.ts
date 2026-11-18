/**
 * The logo the group's widget shows in one theme (`GET /v1/product-groups/{groupId}/widget-appearance/logos/{theme}`, ADR-0116 §5): its own or the organization's, for
 * the preview of the group's page. The BFF streams it as an image that can neither run nor be sniffed, and that is never kept (a new upload has the same address). An
 * answer that is no file is never passed on.
 */
export default defineEventHandler(async (event) => {
  const { groupId, theme } = parseShape(productGroupParams.extend(organizationWidgetLogoParams.shape), getRouterParams(event));
  const file: unknown = await callApi(event, (client, options) => client.productGroupWidgetLogosRead(groupId, theme, options));
  if (!(file instanceof Blob)) throw createError({ statusCode: 502, data: { code: 'UNKNOWN' } });
  setResponseHeaders(event, {
    'content-type': file.type === '' ? 'application/octet-stream' : file.type,
    'content-length': file.size,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, no-store',
  });
  return new Uint8Array(await file.arrayBuffer());
});
