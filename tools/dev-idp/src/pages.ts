export interface IdentityChoice {
  readonly label: string;
  readonly subject: string;
  readonly email: string;
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

const hidden = (name: string, value: string): string => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;

const STYLE = 'body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}label{display:block;margin:.75rem 0 .25rem}input[type=text],input[type=email]{width:100%;padding:.4rem}button{margin-top:1rem;padding:.5rem 1rem}';

const document = (title: string, body: string, head = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style>${head}</head><body>${body}</body></html>`;

/** The chooser: stands in for the logged-in session of a product's own login. Plain HTML, development only. */
export function chooserPage(input: { readonly state: string; readonly redirectUri: string; readonly identities: readonly IdentityChoice[] }): string {
  const presets = input.identities
    .map(
      (identity) =>
        `<form method="post" action="/tasuke/sso">${hidden('state', input.state)}${hidden('redirect_uri', input.redirectUri)}${hidden('subject', identity.subject)}${hidden('email', identity.email)}<button type="submit">${escapeHtml(identity.label)}</button></form>`,
    )
    .join('');
  const body = `<h1>Development identity provider</h1><p>Imitates the product login of the bridge handoff. Local development and CI only.</p>${presets}<form method="post" action="/tasuke/sso">${hidden('state', input.state)}${hidden('redirect_uri', input.redirectUri)}<label for="subject">Subject</label><input type="text" id="subject" name="subject" required maxlength="255"><label for="email">Email</label><input type="email" id="email" name="email" required><button type="submit">Sign in</button></form>`;
  return document('Development identity provider', body);
}

/** The sign-in page of the OpenID Connect flow: the authorization request travels in hidden fields, the person is picked or typed in. */
export function oidcChooserPage(input: { readonly fields: Readonly<Record<string, string>>; readonly clientId: string; readonly identities: readonly IdentityChoice[] }): string {
  const request = Object.entries(input.fields).map(([name, value]) => hidden(name, value)).join('');
  const presets = input.identities
    .map((identity) => `<form method="post" action="/oidc/authorize">${request}${hidden('subject', identity.subject)}${hidden('email', identity.email)}<button type="submit">${escapeHtml(identity.label)}</button></form>`)
    .join('');
  const body = `<h1>Development identity provider</h1><p>Sign in to <strong>${escapeHtml(input.clientId)}</strong> (OpenID Connect). Local development and CI only.</p>${presets}<form method="post" action="/oidc/authorize">${request}<label for="subject">Subject</label><input type="text" id="subject" name="subject" required maxlength="255"><label for="email">Email</label><input type="email" id="email" name="email" required><button type="submit">Sign in</button></form>`;
  return document('Development identity provider', body);
}

/** OIDC `form_post` style: the token travels in the body of a POST to the panel, never in a URL (logs, referrers, history). */
export function handoffPage(input: { readonly redirectUri: string; readonly state: string; readonly token: string; readonly nonce: string }): string {
  const body = `<form method="post" action="${escapeHtml(input.redirectUri)}" id="handoff">${hidden('state', input.state)}${hidden('subject_token', input.token)}<noscript><p>Continue to the panel.</p><button type="submit">Continue</button></noscript></form><script nonce="${input.nonce}">document.getElementById('handoff').submit();</script>`;
  return document('Signing in', body);
}

export function errorPage(message: string): string {
  return document('Request refused', `<h1>Request refused</h1><p>${escapeHtml(message)}</p>`);
}
