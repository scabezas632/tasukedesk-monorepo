/** ADR-0170 §4, §8: the administrator of the product turns «Sugerir artículos en el widget» on or off, names its academy and says where it is. Only what is sent changes. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(knowledgeSettingsBody, await readBody(event));
  await callApi(event, (client, options) => client.knowledgeProductsChangeSettings(productId, body, options));
  return noContent(event);
});
