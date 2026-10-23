/** Who changed a product or team quick reply and when (`GET /v1/canned-responses/{id}/history`, ADR-0080 §10), newest first, without its text. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  return callApi(event, (client, options) => client.cannedResponsesHistory(id, options));
});
