/** ADR-0191 §6: how many tickets those periods reach today. It changes nothing; it is a POST because the periods of the products come in the body. */
export default defineEventHandler(async (event) => {
  const body = parseShape(dataRetentionPreviewBody, await readBody(event));
  return callApi(event, (client, options) => client.dataRetentionPreview(body, options));
});
