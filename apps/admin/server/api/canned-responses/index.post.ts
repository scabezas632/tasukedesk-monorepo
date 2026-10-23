/** A new quick reply (`POST /v1/canned-responses`, ADR-0078 §2-§6): the API decides who may create in that scope and names the field it refuses. */
export default defineEventHandler(async (event) => {
  const body = parseShape(createCannedResponseBody, await readBody(event));
  return callApi(event, (client, options) => client.cannedResponsesCreate(body, options));
});
