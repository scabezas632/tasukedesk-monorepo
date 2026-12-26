/** Adds a component (ADR-0173 §3). Only the shape is checked here; the rest is the API's to say. */
export default defineEventHandler(async (event) => {
  const body = parseShape(serviceComponentAddBody, await readBody(event));
  const created = await callApi(event, (client, options) => client.serviceComponentsAddComponent(body, options));
  setResponseStatus(event, 201);
  return created;
});
