/** Reorders the components of a group, or those without one (ADR-0173 §3): the complete list of ids in the new order. */
export default defineEventHandler(async (event) => {
  const body = parseShape(serviceComponentOrderBody, await readBody(event));
  await callApi(event, (client, options) => client.serviceComponentsOrderComponents(body, options));
  return noContent(event);
});
