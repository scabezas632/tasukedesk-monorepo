/** The reasons a login can end on the login page, as the BFF puts them in the address (`?error=<code>`). The page has copy (`errors.<code>`) for exactly these; anything else reads as `UNKNOWN`. */
export const LOGIN_ERROR_CODES: readonly string[] = ['AUTHENTICATION_FAILED', 'RATE_LIMITED', 'IDENTITY_PROVIDER_UNAVAILABLE', 'AUTHENTICATION_NOT_CONFIGURED', 'LOGIN_STATE_INVALID', 'API_UNREACHABLE', 'SIGN_IN_RESTART_REQUIRED', 'SIGN_IN_CANCELLED', 'TENANT_SUSPENDED', 'IDENTITY_LINKED_TO_ANOTHER_AGENT', 'UNKNOWN'];

/** F84: the agent's organization is suspended. The BFF ends the panel session and the login page says why (`errors.TENANT_SUSPENDED`). */
export const TENANT_SUSPENDED = 'TENANT_SUSPENDED';
