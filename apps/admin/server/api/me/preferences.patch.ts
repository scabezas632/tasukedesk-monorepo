/** ADR-0102 §5: a partial change of the agent's preferences, merged and validated by the API, which answers them whole. */
export default defineEventHandler(async (event) => {
  const body = parseShape(updatePreferencesBody, await readBody(event));
  return callApi(event, (client, options) => client.profileUpdatePreferences(body as Parameters<typeof client.profileUpdatePreferences>[0], options));
});
