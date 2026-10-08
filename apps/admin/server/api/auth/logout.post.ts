/** Ends the panel session: revokes the API session with the refresh token and clears the sealed cookie. The cookie goes even if the API cannot be reached. */
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event);
  const refreshToken = session.secure?.refreshToken;
  if (refreshToken !== undefined) {
    try {
      await sessionClient().authRevokeSession({ refreshToken }, forwardedFor(clientAddressOf(event)));
    } catch {
      console.warn('logout_revocation_failed'); // the session still ends here; the API's own limits (idle, absolute) end the other one
    }
  }
  await endSession(event);
  setResponseStatus(event, 204);
  return null;
});
