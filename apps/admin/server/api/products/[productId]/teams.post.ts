export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(createTeamBody, await readBody(event));
  return callApi(event, (client, options) => client.teamsCreate(productId, body, options));
});
