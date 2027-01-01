/** The dashboards of several products the agent sees (`GET /v1/report-dashboards`, ADR-0192 §8): the API leaves out the ones that ask for more than their role in some product. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.organizationReportDashboardsList(options)));
