/**
 * The logo of one theme of the group's widget (`PUT /v1/product-groups/{groupId}/widget-appearance/logos/{theme}`, ADR-0116 §5 with ADR-0107 §21): one file, passed on
 * to the API with the agent's session. The BFF refuses a body that does not say its length (411) and one over the limit (413) before reading it; the API reads the bytes
 * again, judges their type by content, size and dimensions, re-encodes them and answers the new view.
 */
export default defineEventHandler(async (event) => {
  const { groupId, theme } = parseShape(productGroupParams.extend(organizationWidgetLogoParams.shape), getRouterParams(event));
  const length = Number(getRequestHeader(event, 'content-length') ?? Number.NaN);
  if (!Number.isFinite(length) || length < 0) throw createError({ statusCode: 411, data: { code: 'LENGTH_REQUIRED' } });
  if (length > MAX_WIDGET_LOGO_REQUEST_BYTES) throw createError({ statusCode: 413, data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
  const contentType = getRequestHeader(event, 'content-type') ?? '';
  const parts = contentType.startsWith('multipart/form-data') ? ((await readMultipartFormData(event)) ?? []) : [];
  const part = parts.find((candidate) => candidate.name === 'file' && candidate.filename !== undefined);
  if (part === undefined || parts.length !== 1) throw createError({ statusCode: 422, data: { code: 'INVALID_WIDGET_LOGO_IMAGE' } });
  if (part.data.byteLength > MAX_WIDGET_LOGO_BYTES) throw createError({ statusCode: 413, data: { code: 'WIDGET_LOGO_TOO_LARGE' } });
  const file = new File([new Uint8Array(part.data)], 'logo', { type: part.type ?? 'application/octet-stream' });
  return callApi(event, (client, options) => client.productGroupWidgetLogosUpload(groupId, theme, { file }, options));
});
