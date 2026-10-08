import { urls } from './ports';

/**
 * A token of the development identity provider for `subject`, obtained the way the browser does: the chooser posts to `/tasuke/sso` and the provider answers a page that carries the signed
 * token in a form field. Node's fetch sends no `Sec-Fetch-Site`, so the provider takes the `Origin` of its own (`ownOrigins`).
 */
export async function providerToken(subject: string, email: string): Promise<string> {
  const response = await fetch(`${urls.idp}/tasuke/sso`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: urls.idp },
    body: new URLSearchParams({ state: 'test-state', redirect_uri: `${urls.admin}/api/auth/callback`, subject, email }),
  });
  const html = await response.text();
  const token = /name="subject_token" value="([^"]+)"/.exec(html)?.[1];
  if (!response.ok || token === undefined) throw new Error(`The development provider did not sign a token (${String(response.status)})`);
  return token;
}
