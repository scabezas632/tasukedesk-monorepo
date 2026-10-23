/** Changes the fields given of a quick reply (`PATCH /v1/canned-responses/{id}`, ADR-0078 §6). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  const body = parseShape(updateCannedResponseBody, await readBody(event));
  await callApi(event, (client, options) => client.cannedResponsesUpdate(id, body, options));
  return noContent(event);
});
