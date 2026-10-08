/** Ends the panel session: revokes the API session with the refresh token and clears the sealed cookie. The cookie goes even if the API cannot be reached. */
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event);
  const refreshToken = session.secure?.refreshToken;
  if (refreshToken !== undefined) await revokeQuietly(refreshToken, clientAddressOf(event)); // the session still ends here if the API cannot be reached
  await endSession(event);
  setResponseStatus(event, 204);
  return null;
});
