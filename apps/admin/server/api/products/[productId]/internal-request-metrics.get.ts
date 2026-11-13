/** The internal request metrics of a product for a period (`GET /v1/products/{productId}/internal-request-metrics`, ADR-0110 §6): its tickets that waited on other products in `[from, to)`. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const query = parseShape(satisfactionSurveyMetricsQuery, getQuery(event));
  return callApi(event, (client, options) => client.internalRequestMetricsRead(productId, query, options));
});
