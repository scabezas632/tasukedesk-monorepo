/** One bulletin, with the widgets of the organization and what each one shows of it (ADR-0173 §3). */
export default defineEventHandler((event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  return callApi(event, (client, options) => client.bulletinsRead(id, options));
});
