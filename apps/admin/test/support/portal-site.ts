import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as ask } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ports, urls } from './ports';

/**
 * ADR-0176 §2, §4: the domain of a portal and the product that lets its customers in, each at an `https` name of its own, as in production. The way in is made of redirects and cookies between
 * two sites, and Playwright does not answer a redirected request in the place of the network: here the browser really makes them. Use it with `portalBrowser` in `test.use`.
 */
export const PRODUCT_PAGE = 'https://app.example.net/entrar';
const NAMES = [urls.portal, PRODUCT_PAGE].map((url) => new URL(url).hostname);
export const portalBrowser = { ignoreHTTPSErrors: true, launchOptions: { args: [`--host-resolver-rules=${NAMES.map((name) => `MAP ${name} 127.0.0.1:${String(ports.portal)}`).join(',')}`] } };

/** A certificate of this run only, which nobody signed. */
function certificate(): { readonly key: string; readonly cert: string } {
  const folder = mkdtempSync(join(tmpdir(), 'tasuke-portal-'));
  try {
    const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${NAMES[0] ?? ''}`, '-addext', `subjectAltName=${NAMES.map((name) => `DNS:${name}`).join(',')}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
    return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Both sites, until `close`. `sign` is what the product does with the number of the visit: the token of its customer. */
export async function openPortalSites(sign: (nonce: string) => string): Promise<{ close(): Promise<void> }> {
  const server = createServer(certificate(), (request, response) => {
    if (request.headers.host === new URL(PRODUCT_PAGE).host) {
      const nonce = new URL(request.url ?? '/', PRODUCT_PAGE).searchParams.get('nonce') ?? '';
      const form = `<form method="post" action="${urls.portal}/sign-in/return"><input type="hidden" name="token" value="${sign(nonce)}"></form><script>document.forms[0].submit()</script>`;
      response.writeHead(200, { 'content-type': 'text/html' }).end(form);
      return;
    }
    const passed = ask(`${urls.api}${request.url ?? '/'}`, { method: request.method, headers: { ...request.headers, 'x-forwarded-proto': 'https' } }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    passed.on('error', () => response.destroy());
    request.pipe(passed);
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(ports.portal, '127.0.0.1', resolve));
  if ((server.address() as AddressInfo).port !== ports.portal) throw new Error('the sites of the portal are not where the browser looks for them');
  return {
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
