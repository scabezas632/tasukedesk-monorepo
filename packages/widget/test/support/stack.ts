import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@tasuke/sdk';
import type { CustomerPublicKey, TasukeClient } from '@tasuke/sdk';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { widgetUrl } from './ports.ts';
import type { StackPorts } from './ports.ts';
import type { RealStack } from './real-stack.ts';

/**
 * The real stack of the widget's browser tests (W5e): a throwaway MongoDB, the Tasuke Desk API and the development identity provider, each started from its build
 * (`corepack pnpm --filter <name> start`, as the panel's stack does; turbo builds them first), and the arrangement the tests need, made through the API itself:
 * a product with its help desk, whose customer identity is the PUBLIC KEY of the development host (ADR-0023, ADR-0044) and whose allowed origin is the host's page.
 * Set E2E_MONGODB_URI to use a MongoDB you already run.
 */
const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const ADMIN = { provider: 'dev-idp', subject: 'e2e-widget-admin', email: 'widget-admin@example.test', displayName: 'Widget Admin' } as const;

function start(name: string, filter: string, env: Record<string, string>): ChildProcess {
  const child = spawn('corepack', ['pnpm', '--filter', filter, 'start'], {
    cwd: repositoryRoot,
    detached: true, // its own process group: pnpm starts node, and both must go
    stdio: process.env['E2E_VERBOSE'] === undefined ? 'ignore' : 'inherit',
    env: { COURSE: process.env['COURSE'] ?? '', HOME: process.env['HOME'] ?? '', NODE_ENV: 'production', ...env },
  });
  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null && signal === null) console.error(`${name} exited with code ${String(code)} (set E2E_VERBOSE=1 to see its output)`);
  });
  return child;
}

async function waitFor(name: string, url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`${name} did not become ready at ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const stopProcess = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.pid === undefined || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      resolve();
    }
    setTimeout(resolve, 5000).unref();
  });

/** A token of the development identity provider, obtained the way its sign-in page answers it (see apps/admin/test/support/provider-token.ts). */
async function providerToken(idpUrl: string, subject: string, email: string): Promise<string> {
  const response = await fetch(`${idpUrl}/tasuke/sso`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: idpUrl },
    body: new URLSearchParams({ state: 'widget-test', redirect_uri: `${widgetUrl}/callback`, subject, email }),
  });
  const token = /name="subject_token" value="([^"]+)"/.exec(await response.text())?.[1];
  if (!response.ok || token === undefined) throw new Error(`The development provider did not sign a token (${String(response.status)})`);
  return token;
}

async function agentToken(ports: StackPorts, subject: string, email: string): Promise<string> {
  const anonymous = createClient({ baseUrl: ports.apiUrl, auth: { type: 'none' } });
  return (await anonymous.authExchange({ subjectToken: await providerToken(ports.idpUrl, subject, email) })).accessToken;
}
const asAgent = (ports: StackPorts, token: string): TasukeClient => createClient({ baseUrl: ports.apiUrl, auth: { type: 'bearer', getToken: () => token } });

/** The public key of the development host's signing key (its PEM is in the environment of the run), as the JWK a product configures. */
function hostPublicJwk(signingKeyPem: string): CustomerPublicKey {
  const jwk = createPublicKey(signingKeyPem).export({ format: 'jwk' });
  return { kid: 'demo-key', kty: jwk.kty ?? 'OKP', ...(jwk.crv === undefined ? {} : { crv: jwk.crv }), ...(jwk.x === undefined ? {} : { x: jwk.x }) };
}

const letters = (length: number): string => Array.from(randomBytes(length), (byte) => String.fromCharCode(65 + (byte % 26))).join('');

export async function startRealStack(signingKeyPem: string, ports: StackPorts): Promise<{ readonly stack: RealStack; readonly stop: () => Promise<void> }> {
  let memory: MongoMemoryReplSet | undefined;
  let mongoUri = process.env['E2E_MONGODB_URI'];
  if (mongoUri === undefined) {
    process.env['MONGOMS_VERSION'] ??= (JSON.parse(readFileSync(`${repositoryRoot}apps/api/package.json`, 'utf8')) as { config: { mongodbMemoryServer: { version: string } } }).config.mongodbMemoryServer.version;
    memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    mongoUri = memory.getUri();
  }
  const { apiPort, idpPort, apiUrl, idpUrl } = ports;
  const database = `tasuke_widget_${randomBytes(4).toString('hex')}`;
  const { privateKey } = generateKeyPairSync('ed25519');
  const children: ChildProcess[] = [];
  const stop = async (): Promise<void> => {
    await Promise.all(children.map(stopProcess));
    await memory?.stop();
  };
  try {
    children.push(start('dev-idp', 'dev-idp', { DEV_IDP_PORT: String(idpPort) }));
    children.push(
      start('api', 'api', {
        PORT: String(apiPort),
        MONGODB_URI: mongoUri.replace(/\/?(\?|$)/, `/${database}$1`),
        AGENT_IDENTITY_PROVIDERS: JSON.stringify([{ name: ADMIN.provider, issuer: idpUrl, jwksUri: `${idpUrl}/.well-known/jwks.json`, audience: 'tasuke-agent' }]),
        AGENT_TOKEN_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim(),
        AGENT_TOKEN_KEY_ID: 'widget-e2e-key',
        AGENT_SESSION_TOKEN_SECRET: randomBytes(32).toString('hex'),
        BOOTSTRAP_ADMIN_PROVIDER: ADMIN.provider,
        BOOTSTRAP_ADMIN_SUBJECT: ADMIN.subject,
        BOOTSTRAP_ADMIN_NAME: ADMIN.displayName,
        CUSTOMER_PUBLIC_URL: apiUrl.replace('localhost', '127.0.0.1'), // the same server by its other name (ADR-0170 §8): only the public pages answer there
      }),
    );
    await Promise.all([waitFor('dev-idp', `${idpUrl}/.well-known/jwks.json`), waitFor('api', `${apiUrl}/v1/health`)]);

    // The arrangement, through the API: a platform admin creates the products and an agent; the agent, PRODUCT_ADMIN of the product, configures it.
    const admin = asAgent(ports, await agentToken(ports, ADMIN.subject, ADMIN.email));
    const prefix = letters(4);
    const { id: productId } = await admin.productsCreate({ name: `Obra Pro ${prefix}`, prefix, timeZone: 'America/Santiago' });
    const { id: closedProductId } = await admin.productsCreate({ name: `Cerrado ${prefix}`, prefix: `${prefix}X`, timeZone: 'America/Santiago' });
    const person = { subject: `widget-agent-${prefix.toLowerCase()}`, email: `ada-${prefix.toLowerCase()}@example.test` };
    const { id: agentId } = await admin.agentsRegister({ displayName: 'Ada Soporte' });
    await admin.agentsLinkIdentity(agentId, { provider: ADMIN.provider, subject: person.subject });
    await admin.agentsGrantRole(agentId, productId, { role: 'PRODUCT_ADMIN' });
    await admin.agentsGrantRole(agentId, closedProductId, { role: 'PRODUCT_ADMIN' });
    await admin.companiesCreate({ name: 'Constructora Ficticia' }); // the one the host says its customers are of
    const configurer = asAgent(ports, await agentToken(ports, person.subject, person.email));
    // ADR-0030: the product may already have its level-1 help desk (CreateProduct seeds one); create it only when it is missing.
    const seeded = (await configurer.teamsList(productId)).items.find((team) => team.level === 1);
    const teamId = seeded?.id ?? (await configurer.teamsCreate(productId, { name: 'Mesa de ayuda', level: 1 })).id;
    await configurer.teamsAddMember(teamId, { agentId });
    await configurer.productsConfigureIdentity(productId, { issuer: `${widgetUrl}/demo`, publicKeys: [hostPublicJwk(signingKeyPem)], algorithms: ['EdDSA'], allowedOrigins: [widgetUrl] });
    // The closed product verifies its customers too (the host's key; an issuer of its own, one per product) but allows only ANOTHER origin, so the host page is
    // refused for its origin alone (ADR-0044), not for an identity it lacks.
    await configurer.productsConfigureIdentity(closedProductId, {
      issuer: `${widgetUrl}/demo-closed`,
      publicKeys: [hostPublicJwk(signingKeyPem)],
      algorithms: ['EdDSA'],
      allowedOrigins: ['https://elsewhere.example.com'],
    });
    const { id: app } = await configurer.topicsAdd(productId, { name: 'Aplicación móvil' });
    const { id: login } = await configurer.topicsAdd(productId, { name: 'Inicio de sesión', parentTopicId: app });
    await configurer.topicsAdd(productId, { name: 'Facturación' });
    const helpDeskToken = await agentToken(ports, person.subject, person.email); // after the membership: a token for the agent as they are now
    return { stack: { apiUrl, productId, prefix, closedProductId, agentToken: helpDeskToken, topics: { app, login } }, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
