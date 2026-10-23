/** Deletes a quick reply for good (`DELETE /v1/canned-responses/{id}`, ADR-0078 §8): a personal one, or a product or team one already archived. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  await callApi(event, (client, options) => client.cannedResponsesDelete(id, options));
  return noContent(event);
});
