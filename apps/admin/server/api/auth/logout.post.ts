import { logout } from '../../utils/logout';

/** Ends the panel session: revokes the API session with the refresh token and clears the sealed cookie. The cookie goes whatever happens to the revocation (see `logout`). */
export default defineEventHandler(async (event) => {
  await logout({
    refreshToken: async () => (await getUserSession(event)).secure?.refreshToken,
    clientAddress: () => clientAddressOf(event),
    revoke: revokeQuietly,
    end: () => endSession(event),
  });
  setResponseStatus(event, 204);
  return null;
});
