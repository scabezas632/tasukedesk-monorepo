import type { CreateOrganizationReportDashboardRequest } from '@tasuke/sdk';

/** A supervisor of every product named creates a dashboard over them (`POST /v1/report-dashboards`, ADR-0192 §8). Answers its id. */
export default defineEventHandler(async (event) => {
  const body = parseShape<CreateOrganizationReportDashboardRequest>(createOrganizationReportDashboardBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsCreate(body, options));
});
