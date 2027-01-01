/** ADR-0191 §3: what the person is told of the internal texts, in the words of the officer. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  const body = parseShape(privacyExtractBody, await readBody(event));
  await callApi(event, (client, options) => client.disclosuresExtract(id, body, options));
  return noContent(event);
});
