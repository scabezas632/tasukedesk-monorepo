import type { PreviewOrganizationReportCardRequest } from '@tasuke/sdk';

/** The result over some products of a card that is not saved yet (`POST /v1/report-dashboards/preview`, ADR-0192 §9). A read: nothing is written. */
export default defineEventHandler(async (event) => {
  const body = parseShape<PreviewOrganizationReportCardRequest>(previewOrganizationReportCardBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationReportDashboardsPreview(body, options));
});
