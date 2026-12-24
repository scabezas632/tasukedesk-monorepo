/** ADR-0170 §10: the administrator of the product erases, for good, everything its academy keeps of a contact. */
export default defineEventHandler(async (event) => {
  const { productId, contactId } = parseShape(productReaderParams, getRouterParams(event));
  await callApi(event, (client, options) => client.articleReadingsErase(productId, contactId, options));
  return noContent(event);
});
