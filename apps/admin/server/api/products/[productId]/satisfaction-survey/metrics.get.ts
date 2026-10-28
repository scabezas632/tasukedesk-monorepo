/** The CSAT report of a product for a period (`GET /v1/products/{productId}/satisfaction-survey/metrics`, ADR-0086 §7): the surveys sent in `[from, to)` and their answers. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const query = parseShape(satisfactionSurveyMetricsQuery, getQuery(event));
  return callApi(event, (client, options) => client.productsSatisfactionSurveyMetrics(productId, query, options));
});
