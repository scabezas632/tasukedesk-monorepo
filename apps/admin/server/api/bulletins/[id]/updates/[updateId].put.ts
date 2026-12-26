/** Corrects the text of a published update, which shows «Editada» from then on. */
export default defineEventHandler(async (event) => {
  const { id, updateId } = parseShape(bulletinUpdateParams, getRouterParams(event));
  const body = parseShape(bulletinCorrectBody, await readBody(event));
  return callApi(event, (client, options) => client.bulletinsCorrect(id, updateId, body, options));
});
