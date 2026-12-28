/** What all the pages share. */
export default defineEventHandler(async (event) => {
  const body = parseShape(statusPagesSettingsBody, await readBody(event));
  await callApi(event, (client, options) => client.statusPagesConfigure(body, options));
  return noContent(event);
});
