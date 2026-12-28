import { execFileSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as ask } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ports, urls } from './ports';
import type { Workspace } from './seed';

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

type EnterPortal = (nonce: string | null, user: { readonly id: string; readonly email: string; readonly name: string }) => { readonly status: number; readonly headers: Record<string, string>; readonly body: string };

/** The page of the product is the example of the guide (docs/06), as a company would copy it: only its constants change. The product of `world` is given the public half of its key. */
async function enterPortalOf(world: Workspace): Promise<EnterPortal> {
  const guide = readFileSync(new URL('../../../../docs/06-integraciones.md', import.meta.url), 'utf8');
  const example = /```js\n(\/\/ enter-portal\.mjs[\s\S]*?)```/.exec(guide)?.[1];
  if (example === undefined) throw new Error('the guide has no example of the page that lets a customer in');
  const issuer = `https://${world.prefix.toLowerCase()}.example.test`;
  const { privateKey } = generateKeyPairSync('ed25519');
  const { kty = 'OKP', crv = '', x = '' } = createPublicKey(privateKey).export({ format: 'jwk' });
  await world.asAgent.productsConfigureIdentity(world.productId, { issuer, publicKeys: [{ kid: 'tasuke-1', kty, crv, x }], algorithms: ['EdDSA'] });
  const folder = mkdtempSync(join(tmpdir(), 'tasuke-example-'));
  try {
    const file = join(folder, 'enter-portal.mjs');
    writeFileSync(file, example.replace('https://academy.tuempresa.com', urls.portal).replace('https://app.tuempresa.com', issuer));
    process.env['TASUKE_PRIVATE_KEY'] = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    return ((await import(pathToFileURL(file).href)) as { readonly enterPortal: EnterPortal }).enterPortal;
  } finally {
    delete process.env['TASUKE_PRIVATE_KEY'];
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Both sites, until `close`: the domain of the portal, and the product of `world` with a customer who has a session in it. */
export async function openPortalSites(world: Workspace, name: string): Promise<{ close(): Promise<void> }> {
  const enterPortal = await enterPortalOf(world);
  const user = { id: `customer-${randomUUID()}`, email: `${randomUUID()}@example.test`, name };
  const server = createServer(certificate(), (request, response) => {
    if (request.headers.host === new URL(PRODUCT_PAGE).host) {
      const { status, headers, body } = enterPortal(new URL(request.url ?? '/', PRODUCT_PAGE).searchParams.get('nonce'), user);
      response.writeHead(status, headers).end(body);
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
