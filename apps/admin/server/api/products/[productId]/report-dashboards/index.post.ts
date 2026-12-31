import type { CreateReportDashboardRequest } from '@tasuke/sdk';

/** A supervisor creates a dashboard (`POST /v1/products/{productId}/report-dashboards`, ADR-0192 §4). Answers its id. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape<CreateReportDashboardRequest>(createReportDashboardBody, await readBody(event));
  return callApi(event, (client, options) => client.reportDashboardsCreate(productId, body, options));
});
