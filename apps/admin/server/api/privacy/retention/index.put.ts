/** ADR-0191 §6: saves the periods with the count that was confirmed; from the first save, what is over its period is erased every day. */
export default defineEventHandler(async (event) => {
  const body = parseShape(dataRetentionBody, await readBody(event));
  return callApi(event, (client, options) => client.dataRetentionConfigure(body, options));
});
