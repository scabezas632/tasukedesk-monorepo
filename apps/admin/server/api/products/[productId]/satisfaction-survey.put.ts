/** The PRODUCT_ADMIN configures the satisfaction survey (`PUT /v1/products/{productId}/satisfaction-survey`, ADR-0086). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(satisfactionSurveyBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureSatisfactionSurvey(productId, body, options));
  return noContent(event);
});
