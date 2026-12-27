/** Says that a component that an alert suggested is not part of a bulletin. */
export default defineEventHandler(async (event) => {
  const { id, componentId } = parseShape(bulletinComponentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.bulletinsIgnore(id, componentId, options));
  return noContent(event);
});
