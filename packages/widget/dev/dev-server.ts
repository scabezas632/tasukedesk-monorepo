// The development host of the widget: serves the demo page (a FICTIONAL product, clearly marked) and the built bundle, mints
// customer tokens the way a product backend would, and answers `/v1/...` either with the in-memory fake (default) or by
// proxying to a running Tasuke Desk API on the same origin. DEVELOPMENT AND TESTS ONLY; never shipped.
import { createPublicKey, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import { DEMO_ACADEMY, DEMO_ARTICLES, DEMO_EXAMS, DEMO_COURSES, DEMO_LEARNING_PATHS, DEMO_PICTURE } from './demo-articles.ts';
import { DEMO_PEOPLE } from './demo-people.ts';
import { DEMO_ALIASES, DEMO_PROJECTS, DEMO_TOPICS, seedDemo } from './demo-seed.ts';
import { FakeAcademy } from './fake-academy.ts';
import { FakeApi } from './fake-api.ts';

export type DevApi = { readonly kind: 'fake'; readonly seed?: boolean } | { readonly kind: 'proxy'; readonly target: string };

export interface DevServerOptions {
  /** 0 picks a free port. */
  readonly port: number;
  readonly host?: string;
  readonly api: DevApi;
  /** The product key the demo page uses and the fake accepts. */
  readonly productKey?: string;
  /** The group key the fake accepts for the demo's product group (ADR-0116). */
  readonly groupKey?: string;
  /**
   * The Ed25519 private key (PKCS#8 PEM) the host signs customer tokens with. Left out, a new one for each start. The browser tests pass theirs, so the real API they
   * configure (a product's public key, ADR-0023, ADR-0044) verifies the tokens of this host.
   */
  readonly signingKeyPem?: string;
}

export interface DevServer {
  readonly url: string;
  readonly productKey: string;
  readonly groupKey: string;
  readonly fake: FakeApi | undefined;
  close(): Promise<void>;
}

const packageRoot = fileURLToPath(new URL('../', import.meta.url));

/** The options of HOST fields a token signs (`tasuke_fields`, ADR-0118 §7), by field key; what is not `{ options: [{ value, label }] }` is left out. */
function hostOptionsOf(claim: unknown): Record<string, Array<{ value: string; label: string }>> {
  if (typeof claim !== 'object' || claim === null) return {};
  const options: Record<string, Array<{ value: string; label: string }>> = {};
  for (const [key, entry] of Object.entries(claim)) {
    const listed: unknown = (entry as { options?: unknown } | null)?.options;
    if (!Array.isArray(listed)) continue;
    options[key] = (listed as unknown[]).filter((option): option is { value: string; label: string } => {
      const { value, label } = (option ?? {}) as { value?: unknown; label?: unknown };
      return typeof value === 'string' && typeof label === 'string';
    });
  }
  return options;
}
/** URL prefix → folder. Nothing outside these folders is ever served. */
const STATIC: Readonly<Record<string, string>> = {
  '/dist/': resolve(packageRoot, 'dist'),
  '/demo/': resolve(packageRoot, 'demo'),
  '/harness/': resolve(packageRoot, 'test', 'harness'),
};
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const CUSTOMER = /^[a-z0-9-]{1,40}$/;

function serveFile(response: ServerResponse, path: string): void {
  response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(path).pipe(response);
}

/**
 * The store of the videos of the academy (ADR-0170 §1), which is not the API: every version of `demo-video.webm`, by ranges, as S3 serves them. The browser tests ask with `?hold=<bytes>` for a
 * connection that stops there without closing, and with `?expired` for an address that no longer works.
 */
function serveVideo({ headers }: IncomingMessage, response: ServerResponse, query: URLSearchParams): void {
  if (query.has('expired')) return void response.writeHead(403, { 'content-type': 'application/xml' }).end('<Error><Code>AccessDenied</Code></Error>');
  const video = readFileSync(resolve(packageRoot, 'dev', 'demo-video.webm'));
  const [, from = '0', to = ''] = /^bytes=(\d+)-(\d*)$/.exec(headers.range ?? '') ?? [];
  const [start, end] = [Number(from), to === '' ? video.length - 1 : Math.min(Number(to), video.length - 1)];
  response.writeHead(headers.range === undefined ? 200 : 206, {
    'content-type': 'video/webm',
    'accept-ranges': 'bytes',
    'content-length': end - start + 1,
    ...(headers.range === undefined ? {} : { 'content-range': `bytes ${start}-${end}/${video.length}` }),
  });
  const hold = Number(query.get('hold') ?? video.length);
  if (hold > end) response.end(video.subarray(start, end + 1));
  else response.write(video.subarray(start, Math.max(start, hold)));
}

/** The file a static URL names, or `undefined` when it is outside the served folders or missing. */
function staticFile(pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  for (const [prefix, folder] of Object.entries(STATIC)) {
    if (!decoded.startsWith(prefix)) continue;
    const path = resolve(folder, `.${sep}${decoded.slice(prefix.length)}`);
    if (!path.startsWith(`${folder}${sep}`) || !existsSync(path) || !statSync(path).isFile()) return undefined;
    return path;
  }
  return undefined;
}

function proxy(request: IncomingMessage, response: ServerResponse, target: string): void {
  const upstream = new URL(request.url ?? '/', target);
  const forwarded = httpRequest(upstream, { method: request.method, headers: { ...request.headers, host: upstream.host } }, (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
  });
  forwarded.on('error', () => {
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' });
    response.end('The Tasuke Desk API did not answer');
  });
  request.pipe(forwarded);
}

async function keyPairOf(pem: string): Promise<{ privateKey: CryptoKey; publicKey: CryptoKey }> {
  const publicPem = createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey: await importPKCS8(pem, 'EdDSA'), publicKey: await importSPKI(publicPem, 'EdDSA') };
}

export async function startDevServer(options: DevServerOptions): Promise<DevServer> {
  const host = options.host ?? '127.0.0.1';
  const productKey = options.productKey ?? 'demo-product';
  const groupKey = options.groupKey ?? 'demo-group';
  // The demo product's signing key: a product backend would hold it; the widget never sees it.
  const { privateKey, publicKey } =
    options.signingKeyPem === undefined ? await generateKeyPair('EdDSA', { crv: 'Ed25519' }) : await keyPairOf(options.signingKeyPem);
  const jwk = { ...(await exportJWK(publicKey)), kid: 'demo-key', alg: 'EdDSA', use: 'sig' };
  let origin = '';
  const issuer = () => `${origin}/demo`;

  const fake =
    options.api.kind === 'fake'
      ? new FakeApi({
          productKey,
          groupKey,
          topics: DEMO_TOPICS,
          aliases: DEMO_ALIASES,
          academy: new FakeAcademy(DEMO_ACADEMY, DEMO_ARTICLES, DEMO_PICTURE, DEMO_COURSES, DEMO_EXAMS, DEMO_PEOPLE, DEMO_LEARNING_PATHS),
          verify: async (token) => {
            try {
              const { payload } = await jwtVerify(token, publicKey, { issuer: issuer(), audience: 'tasuke-contact', algorithms: ['EdDSA'] });
              const name = typeof payload['name'] === 'string' ? payload['name'] : '';
              return payload.sub === undefined ? undefined : { customer: payload.sub, name, followsCompany: payload['companyScope'] === true, hostOptions: hostOptionsOf(payload['tasuke_fields']) };
            } catch {
              return undefined;
            }
          },
        })
      : undefined;
  if (fake !== undefined && options.api.kind === 'fake' && options.api.seed === true) seedDemo(fake);

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? '/', origin);
    if (url.pathname.startsWith('/v1/')) {
      if (options.api.kind === 'proxy') return proxy(request, response, options.api.target);
      return fake?.handle(request, response, url);
    }
    if (url.pathname.startsWith('/__fake/') && fake !== undefined && request.method === 'POST') return fake.control(request, response, url);
    if (url.pathname === '/demo/token') {
      // What the host product's backend does for a signed-in user (ADR-0023): a short-lived token for the audience tasuke-contact.
      const customer = url.searchParams.get('customer') ?? 'demo-customer';
      if (!CUSTOMER.test(customer)) return void response.writeHead(400).end();
      // `name`: another one than that of the demo, as when the customer corrects it in the product (ADR-0170 §7).
      const name = url.searchParams.get('name') ?? 'Cliente de demostración';
      // `follows`: the customer follows the training of their company (ADR-0170 §10).
      const companyScope = url.searchParams.has('follows');
      // ADR-0118 §7: the customer's projects, the options of a HOST field keyed `projectId`.
      const claims = { email: `${customer}@example.test`, name, company: 'Constructora Ficticia', companyScope, tasuke_fields: { projectId: { options: DEMO_PROJECTS } } };
      const token = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'EdDSA', kid: jwk.kid })
        .setIssuer(issuer())
        .setAudience('tasuke-contact')
        .setSubject(customer)
        .setJti(randomUUID()) // two tokens of the same second differ (Ed25519 signatures are deterministic)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ token }));
      return;
    }
    if (url.pathname === '/demo/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (/^\/demo\/videos\/\d+p\.webm$/.test(url.pathname)) return serveVideo(request, response, url.searchParams);
    const path = url.pathname === '/' ? resolve(packageRoot, 'demo', 'index.html') : staticFile(url.pathname);
    if (path === undefined) return void response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    serveFile(response, path);
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('Development server error');
    });
  });
  await new Promise<void>((done) => server.listen(options.port, host, done));
  const { port } = server.address() as AddressInfo;
  origin = `http://${host}:${port}`;
  return {
    url: origin,
    productKey,
    groupKey,
    fake,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
