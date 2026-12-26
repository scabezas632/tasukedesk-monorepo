/** Writes a draft (ADR-0173 §2). Only the shape is checked here; the rest is the API's to say. */
export default defineEventHandler(async (event) => {
  const body = parseShape(bulletinCreateBody, await readBody(event));
  const created = await callApi(event, (client, options) => client.bulletinsCreate(body, options));
  setResponseStatus(event, 201);
  return created;
});
