import type { UpdateOrganizationReportDashboardRequest } from '@tasuke/sdk';

/** A supervisor of every product saves a dashboard over the version they read (`PUT /v1/report-dashboards/{reportDashboardId}`, ADR-0192 §8). */
export default defineEventHandler(async (event) => {
  const { reportDashboardId } = parseShape(organizationReportDashboardParams, getRouterParams(event));
  const body = parseShape<UpdateOrganizationReportDashboardRequest>(updateOrganizationReportDashboardBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsUpdate(reportDashboardId, body, options));
});
