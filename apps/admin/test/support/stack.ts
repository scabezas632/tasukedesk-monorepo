import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { agent, gmail, oidcProvider, ports, urls } from './ports';
import { stopGroup, waitForFreePorts } from './processes';

/**
 * The stack of the browser test: a throwaway MongoDB, the Tasuke Desk API, the development identity provider and the panel, all built beforehand
 * (turbo `test:e2e` depends on their `build`). Each runs as `pnpm --filter <name> start` from the repository root, so this package never names another one's path.
 * Set E2E_MONGODB_URI to use a MongoDB you already run (CI service container) instead of a memory server.
 */
export interface Stack {
  stop(): Promise<void>;
}

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url)); // not `.pathname`: that keeps percent encoding (a path with a space) and breaks on Windows

/** Starts `pnpm --filter <filter> start` in its own process group. `pipe`: its standard output is the caller's to read (the setup code of the API log, ADR-0052). */
export function start(name: string, filter: string, env: Record<string, string>, output: 'default' | 'pipe' = 'default'): ChildProcess {
  const child = spawn('corepack', ['pnpm', '--filter', filter, 'start'], {
    cwd: repositoryRoot,
    detached: true, // its own process group: pnpm starts node, and both must go
    stdio: output === 'pipe' ? ['ignore', 'pipe', process.env.E2E_VERBOSE === undefined ? 'ignore' : 'inherit'] : process.env.E2E_VERBOSE === undefined ? 'ignore' : 'inherit',
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NODE_ENV: 'production', ...env },
  });
  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null && signal === null) console.error(`${name} exited with code ${String(code)} (set E2E_VERBOSE=1 to see its output)`);
  });
  return child;
}

export async function waitFor(name: string, url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return; // a server that accepts the connection and never answers must not hang the wait
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`${name} did not become ready at ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** A fake of somebody else's service (test code of the API, never a script of its package: the package becomes the image), run by node from the repository. */
function startFake(name: 'google' | 's3', env: Record<string, string>): ChildProcess {
  const child = spawn('node', [`apps/api/test/support/fake-${name}-server.ts`], {
    cwd: repositoryRoot,
    detached: true, // its own process group, like the others
    stdio: process.env.E2E_VERBOSE === undefined ? 'ignore' : 'inherit',
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
  });
  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null && signal === null) console.error(`fake-${name} exited with code ${String(code)} (set E2E_VERBOSE=1 to see its output)`);
  });
  return child;
}

export async function startStack(): Promise<Stack> {
  await waitForFreePorts([ports.api, ports.admin, ports.idp, ports.google, ports.s3]); // a previous run's API may still be shutting down: its health check would answer for ours
  let memory: MongoMemoryReplSet | undefined;
  let mongoUri = process.env.E2E_MONGODB_URI;
  if (mongoUri === undefined) {
    // The version is the one the API tests use and cache (config.mongodbMemoryServer.version in apps/api/package.json), read from there so there is one source; CI exports it as MONGOMS_VERSION.
    process.env.MONGOMS_VERSION ??= (JSON.parse(readFileSync(`${repositoryRoot}apps/api/package.json`, 'utf8')) as { config: { mongodbMemoryServer: { version: string } } }).config.mongodbMemoryServer.version;
    memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    mongoUri = memory.getUri();
  }
  const database = `tasuke_e2e_${randomBytes(4).toString('hex')}`;
  const mongoDatabaseUri = mongoUri.replace(/\/?(\?|$)/, `/${database}$1`);
  // The address of this run's database, for the workers (Playwright hands them the environment of the global setup): a triage ticket has no route to be created by (SP-9), so it is written there.
  process.env['E2E_STACK_MONGODB_URI'] = mongoDatabaseUri;

  const { privateKey } = generateKeyPairSync('ed25519');
  const signingKey = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

  const children: Array<{ readonly child: ChildProcess; readonly name: string; readonly port: number }> = [];
  const stop = async (): Promise<void> => {
    const stopped = await Promise.allSettled(children.map(({ child, name, port }) => stopGroup(child, { name, port })));
    await memory?.stop();
    const failures = stopped.flatMap((result) => (result.status === 'rejected' ? [String(result.reason instanceof Error ? result.reason.message : result.reason)] : []));
    if (failures.length > 0) throw new Error(`the browser test stack did not stop: ${failures.join('; ')}`);
  };
  // The code flow (ADR-0046 §3): the client the API is at the development provider, and the master key that seals its secret in the API (docs/09). Values of this run only.
  const oidcSecret = randomBytes(32).toString('base64url');
  const oidcCallback = `${urls.admin}/auth/oidc/callback`;
  try {
    children.push({ name: 'dev-idp', port: ports.idp, child: start('dev-idp', 'dev-idp', { DEV_IDP_PORT: String(ports.idp), DEV_IDP_OIDC_CLIENTS: JSON.stringify([{ clientId: oidcProvider.clientId, secret: oidcSecret, redirectUris: [oidcCallback] }]) }) });
    // The mailbox of the stack (ADR-0048): Google's consent and the Gmail API are a fake the API reaches over GMAIL_* (the tests drive it over /_fake/*).
    children.push({ name: 'fake-google', port: ports.google, child: startFake('google', { FAKE_GOOGLE_PORT: String(ports.google), FAKE_GOOGLE_CLIENT_ID: gmail.clientId, FAKE_GOOGLE_CLIENT_SECRET: gmail.clientSecret }) });
    // Where the videos of the articles are kept (ADR-0170 §1): the browser talks to it with the addresses the API signs.
    const storeSecret = randomBytes(16).toString('hex');
    children.push({ name: 'fake-s3', port: ports.s3, child: startFake('s3', { FAKE_S3_PORT: String(ports.s3), FAKE_S3_SECRET: storeSecret, FAKE_S3_ORIGIN: urls.admin }) });
    await Promise.all([waitFor('fake-google', `${urls.google}/_fake/health`), waitFor('fake-s3', `${urls.s3}/_fake/health`)]);
    // The API reads the discovery document of an OIDC entry at boot and does not create the provider when it cannot (docs/09): the provider must answer first.
    await waitFor('dev-idp', `${urls.idp}/oidc/.well-known/openid-configuration`);
    children.push({
      name: 'api',
      port: ports.api,
      child: start('api', 'api', {
        PORT: String(ports.api),
        MONGODB_URI: mongoDatabaseUri,
        AGENT_IDENTITY_PROVIDERS: JSON.stringify([
          { name: agent.provider, issuer: urls.idp, jwksUri: `${urls.idp}/.well-known/jwks.json`, audience: 'tasuke-agent' },
          {
            kind: 'OIDC',
            name: oidcProvider.name,
            displayName: oidcProvider.label,
            issuer: `${urls.idp}/oidc`,
            clientId: oidcProvider.clientId,
            clientSecretVariable: 'E2E_OIDC_CLIENT_SECRET',
            redirectUris: [oidcCallback],
            jit: { enabled: true, allowedDomains: [oidcProvider.jitDomain] },
          },
        ]),
        E2E_OIDC_CLIENT_SECRET: oidcSecret,
        SECRET_SEALING_KEYS: `e2e:${randomBytes(32).toString('base64')}`,
        SECRET_SEALING_ACTIVE_KEY_ID: 'e2e',
        AGENT_TOKEN_SIGNING_KEY: signingKey,
        AGENT_TOKEN_KEY_ID: 'e2e-key',
        AGENT_SESSION_TOKEN_SECRET: randomBytes(32).toString('hex'), // required where sessions are served: the successor of a refresh token is derived from it
        BOOTSTRAP_ADMIN_PROVIDER: agent.provider,
        BOOTSTRAP_ADMIN_SUBJECT: agent.subject,
        BOOTSTRAP_ADMIN_NAME: agent.displayName,
        STATUS_PUBLIC_URLS: urls.status,
        ACADEMY_PUBLIC_URLS: urls.portal,
        WIDGET_BUNDLE_DIR: `${repositoryRoot}packages/widget/dist/served`, // the portal loads the academy from the API, as its image serves it
        TRUSTED_PROXIES: 'loopback', // the panel runs on this machine: its X-Forwarded-For is honored
        GMAIL_OAUTH_CLIENT_ID: gmail.clientId,
        GMAIL_OAUTH_CLIENT_SECRET: gmail.clientSecret,
        GMAIL_OAUTH_REDIRECT_URI: `${urls.admin}/mailboxes/callback`,
        GMAIL_OAUTH_AUTHORIZATION_URL: `${urls.google}/o/oauth2/v2/auth`,
        GMAIL_OAUTH_TOKEN_URL: `${urls.google}/token`,
        GMAIL_OAUTH_REVOKE_URL: `${urls.google}/revoke`,
        GMAIL_API_URL: urls.google,
        GMAIL_POLL_INTERVAL_SECONDS: '5',
        ARTICLE_VIDEO_STORE: 's3',
        ARTICLE_VIDEO_S3_BUCKET: 'videos',
        ARTICLE_VIDEO_S3_REGION: 'us-east-1',
        ARTICLE_VIDEO_S3_ENDPOINT: urls.s3,
        AWS_ACCESS_KEY_ID: 'e2e',
        AWS_SECRET_ACCESS_KEY: storeSecret,
      }),
    });
    children.push({
      name: 'admin',
      port: ports.admin,
      child: start('admin', 'admin', {
        PORT: String(ports.admin),
        NUXT_SESSION_PASSWORD: randomBytes(32).toString('hex'),
        NUXT_TASUKE_API_URL: urls.api,
        NUXT_PANEL_ORIGIN: urls.admin,
        NUXT_AGENT_PROVIDERS: JSON.stringify([
          { name: agent.provider, label: 'Development', ssoUrl: `${urls.idp}/tasuke/sso` },
          { name: oidcProvider.name, label: oidcProvider.label, kind: 'OIDC' },
        ]),
      }),
    });
    await Promise.all([
      waitFor('api', `${urls.api}/v1/health`),
      waitFor('admin', `${urls.admin}/api/auth/providers`),
    ]);
  } catch (error) {
    await stop().catch((stopError: unknown) => console.error(stopError instanceof Error ? stopError.message : stopError)); // the start's error is the one to report
    throw error;
  }
  return { stop };
}
