import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * The stack the seed runs against in its test: a throwaway MongoDB, the API and the development identity provider, both built beforehand
 * (turbo makes `test:e2e` wait for their `build`). Each runs as `pnpm --filter <name> start` from the repository root. The ports are free ones
 * the system picks, so this test can run next to the browser tests of the panel.
 * Set E2E_MONGODB_URI to use a MongoDB you already run instead of a memory server.
 */
export interface Stack {
  readonly api: string;
  readonly idp: string;
  readonly adminSubject: string;
  readonly adminEmail: string;
  stop(): Promise<void>;
}

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const PROVIDER = 'dev-idp';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function start(name: string, filter: string, env: Record<string, string>): ChildProcess {
  const child = spawn('corepack', ['pnpm', '--filter', filter, 'start'], {
    cwd: repositoryRoot,
    detached: true, // its own process group: pnpm starts node, and both must go
    stdio: process.env.E2E_VERBOSE === undefined ? 'ignore' : 'inherit',
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NODE_ENV: 'production', ...env },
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

export async function startStack(): Promise<Stack> {
  let memory: MongoMemoryReplSet | undefined;
  let mongoUri = process.env.E2E_MONGODB_URI;
  if (mongoUri === undefined) {
    // The version the API tests use and cache, read from there so there is one source; CI exports it as MONGOMS_VERSION.
    process.env.MONGOMS_VERSION ??= (JSON.parse(readFileSync(`${repositoryRoot}apps/api/package.json`, 'utf8')) as { config: { mongodbMemoryServer: { version: string } } }).config.mongodbMemoryServer.version;
    memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    mongoUri = memory.getUri();
  }
  const mongoDatabaseUri = mongoUri.replace(/\/?(\?|$)/, `/tasuke_seed_${randomBytes(4).toString('hex')}$1`);
  const [apiPort, idpPort] = [await freePort(), await freePort()];
  const api = `http://127.0.0.1:${String(apiPort)}`;
  const idp = `http://127.0.0.1:${String(idpPort)}`;
  const adminSubject = 'seed-test-admin';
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
        MONGODB_URI: mongoDatabaseUri,
        AGENT_IDENTITY_PROVIDERS: JSON.stringify([{ name: PROVIDER, issuer: idp, jwksUri: `${idp}/.well-known/jwks.json`, audience: 'tasuke-agent' }]),
        AGENT_TOKEN_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim(),
        AGENT_TOKEN_KEY_ID: 'seed-test-key',
        AGENT_SESSION_TOKEN_SECRET: randomBytes(32).toString('hex'),
        BOOTSTRAP_ADMIN_PROVIDER: PROVIDER,
        BOOTSTRAP_ADMIN_SUBJECT: adminSubject,
        BOOTSTRAP_ADMIN_NAME: 'Seed Test Admin',
        TRUSTED_PROXIES: 'loopback',
      }),
    );
    await Promise.all([waitFor('dev-idp', `${idp}/.well-known/jwks.json`), waitFor('api', `${api}/v1/health`)]);
  } catch (error) {
    await stop();
    throw error;
  }
  return { api, idp, adminSubject, adminEmail: 'seed-admin@example.test', stop };
}
