/** ADR-0191 §5: unfreezes the data of somebody, once the officer says that they told the person. */
export default defineEventHandler(async (event) => {
  const { contactId } = parseShape(privacyContactParams, getRouterParams(event));
  const body = parseShape(privacyUnfreezeBody, await readBody(event));
  await callApi(event, (client, options) => client.freezesUnfreeze(contactId, body, options));
  return noContent(event);
});
