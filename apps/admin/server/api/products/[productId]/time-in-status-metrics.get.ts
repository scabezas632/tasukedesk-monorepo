/** The time in status report of a product for a period (`GET /v1/products/{productId}/time-in-status-metrics`, ADR-0114): ids and figures for the tickets that spent time in a status in `[from, to)`. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const query = parseShape(satisfactionSurveyMetricsQuery, getQuery(event));
  return callApi(event, (client, options) => client.timeInStatusMetricsRead(productId, query, options));
});
