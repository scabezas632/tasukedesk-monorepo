import type { PreviewReportCardRequest } from '@tasuke/sdk';

/** The result of a card that is not saved yet (`POST /v1/products/{productId}/report-dashboards/preview`, ADR-0192 §9). A read: nothing is written. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape<PreviewReportCardRequest>(previewReportCardBody, await readBody(event));
  return callApi(event, (client, options) => client.reportDashboardsPreview(productId, body, options));
});
