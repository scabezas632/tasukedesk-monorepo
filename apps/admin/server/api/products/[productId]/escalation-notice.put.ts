/** The PRODUCT_ADMIN turns the escalation notice to the customer on or off and writes its template (`PUT /v1/products/{productId}/escalation-notice`, ADR-0053). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(escalationNoticeBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureEscalationNotice(productId, body, options));
  return noContent(event);
});
