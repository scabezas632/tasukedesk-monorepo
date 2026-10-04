/**
 * Header that carries a service API key. It must equal `API_KEY_HEADER` of `@tasuke/sdk` (`api-key.e2e-spec.ts` fails
 * when the two drift).
 *
 * Caution: `X-API-Key` is also the header an AWS API Gateway usage plan reads. If such a gateway is ever put in front
 * of Tasuke Desk, it would consume the header (and reject Tasuke keys as unknown to the plan) before this guard
 * sees it. Then either disable API-key requirement on the gateway for these routes or change the name on both sides.
 */
export const API_KEY_HEADER = 'X-API-Key';
