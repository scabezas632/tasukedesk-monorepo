/**
 * ADR-0124 §1: starts connecting the organization's Linear workspace. The API answers where to send the browser (Linear's consent screen, `actor=app`); Linear
 * comes back to `/integrations/linear/callback` of this panel. 409 `LINEAR_NOT_CONFIGURED` without a Linear app in the installation.
 */
export default defineEventHandler((event) => callApi(event, (client, options) => client.linearConnectionStart(options)));
