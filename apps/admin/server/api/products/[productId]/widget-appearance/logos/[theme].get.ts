/**
 * The product's own logo of one theme (`GET /v1/products/{productId}/widget-appearance/logos/{theme}`, ADR-0107 §21), for the preview of the «Widget» page. The API
 * answers it to the agents it decides; the BFF streams it as an image that can neither run nor be sniffed, and that is never kept (a new upload has the same
 * address). An answer that is no file is never passed on.
 */
export default defineEventHandler(async (event) => {
  const { productId, theme } = parseShape(widgetLogoParams, getRouterParams(event));
  const file: unknown = await callApi(event, (client, options) => client.productWidgetLogosRead(productId, theme, options));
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
