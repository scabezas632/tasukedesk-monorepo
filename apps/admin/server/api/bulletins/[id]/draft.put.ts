/** Saves a draft. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(bulletinParams, getRouterParams(event));
  const body = parseShape(bulletinDraftBody, await readBody(event));
  return callApi(event, (client, options) => client.bulletinsSaveDraft(id, body, options));
});
