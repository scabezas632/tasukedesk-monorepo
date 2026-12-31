import type { UpdateReportDashboardRequest } from '@tasuke/sdk';

/** A supervisor saves a dashboard over the version they read (`PUT /v1/products/{productId}/report-dashboards/{reportDashboardId}`, ADR-0192). */
export default defineEventHandler(async (event) => {
  const { productId, reportDashboardId } = parseShape(reportDashboardParams, getRouterParams(event));
  const body = parseShape<UpdateReportDashboardRequest>(updateReportDashboardBody, await readBody(event));
  return callApi(event, (client, options) => client.reportDashboardsUpdate(productId, reportDashboardId, body, options));
});
