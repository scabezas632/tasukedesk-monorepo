/** ADR-0170 §4, §8: the administrator of the product turns «Sugerir artículos en el widget» on or off, and names its academy. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(knowledgeSettingsBody, await readBody(event));
  await callApi(event, (client, options) => client.knowledgeProductsChangeSettings(productId, body, options));
  return noContent(event);
});
