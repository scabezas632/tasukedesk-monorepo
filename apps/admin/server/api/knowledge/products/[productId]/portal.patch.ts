/** ADR-0176 §3: what its administrator decides of it. Only what is sent changes; the API says what it still needs to be on. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(knowledgeProductParams, getRouterParams(event));
  const body = parseShape(academyPortalBody, await readBody(event));
  await callApi(event, (client, options) => client.academyPortalsChangeOfProduct(productId, body, options));
  return noContent(event);
});
