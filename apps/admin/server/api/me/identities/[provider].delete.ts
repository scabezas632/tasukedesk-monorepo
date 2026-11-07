/** ADR-0102 §4.5: unlinks one of the agent's identities. Never the last one nor the current session's: the API refuses them (409) and the panel says why. */
export default defineEventHandler(async (event) => {
  const { provider } = parseShape(identityParams, getRouterParams(event));
  await callApi(event, (client, options) => client.profileUnlinkIdentity(provider, options));
  return noContent(event);
});
