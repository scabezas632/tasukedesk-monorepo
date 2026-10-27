/** The satisfaction survey settings of a product (`GET /v1/products/{productId}/satisfaction-survey`, ADR-0086): any agent with a role in it reads them. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsSatisfactionSurvey(productId, options));
});
