/** Adds a group of components (ADR-0173 §3). Only the shape is checked here; the rest is the API's to say. */
export default defineEventHandler(async (event) => {
  const body = parseShape(componentGroupAddBody, await readBody(event));
  const created = await callApi(event, (client, options) => client.serviceComponentsAddGroup(body, options));
  setResponseStatus(event, 201);
  return created;
});
