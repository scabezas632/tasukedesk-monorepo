/** The CSAT report of a product broken down by one dimension (`GET /v1/products/{productId}/satisfaction-survey/metrics/breakdown`, ADR-0086 §7): groups keyed by id, named by the page. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const query = parseShape(satisfactionSurveyBreakdownQuery, getQuery(event));
  return callApi(event, (client, options) => client.productsSatisfactionSurveyBreakdown(productId, query, options));
});
