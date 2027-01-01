/** ADR-0191 §3: asks for the file with the data of the person. It is written in the background, and the request says how it goes. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyFileBody, await readBody(event));
  await callApi(event, (client, options) => client.disclosuresAskFile(id, body, options));
  return noContent(event);
});
