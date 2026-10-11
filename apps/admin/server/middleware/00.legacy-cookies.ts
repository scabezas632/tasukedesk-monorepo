import { retireLegacyCookies } from '../utils/legacy-cookies';
import { securePanel } from '../utils/session-tenant';

/**
 * F83c, before every other middleware: on an https panel (the `__Host-` cookie names, S9) the cookies of before are expired whenever a browser still sends them, and the API
 * session an old session cookie holds is ended when that cookie can still be unsealed with the session password. Local http keeps those names and is left alone.
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  if (!securePanel(config)) return;
  await retireLegacyCookies({
    hostPrefixed: true,
    cookies: parseCookies(event),
    refreshTokenOf: async (sealed) => {
      const unsealed = await unsealSession(event, { password: config.session.password, maxAge: config.session.maxAge }, sealed);
      const refreshToken = (unsealed.data as { secure?: { refreshToken?: unknown } } | undefined)?.secure?.refreshToken;
      return typeof refreshToken === 'string' ? refreshToken : undefined;
    },
    revoke: (refreshToken) => revokeQuietly(refreshToken, clientAddressOf(event)),
    expire: (name, path) => deleteCookie(event, name, { path, secure: true, httpOnly: true }),
  });
});
