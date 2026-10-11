/** Disables a provider: the API revokes the sessions opened through it. The lockout guard is the API's (409 LAST_ADMIN_SIGN_IN_PROVIDER). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(identityProviderParams, getRouterParams(event));
  await callApi(event, (client, options) => client.identityProvidersDisable(id, options));
  return noContent(event);
});
