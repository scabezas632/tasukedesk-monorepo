import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { oidcProvider } from './ports';
import { stopGroup, waitForFreePorts } from './processes';
import { start, waitFor } from './stack';

/**
 * ADR-0052 §4: a self-hosted installation that nobody claimed yet, for the browser test of «Configurar Tasuke». Its own API (no BOOTSTRAP_ADMIN_*, so it offers a setup code
 * and writes it to its log, which this stack reads), its own development identity provider (its OIDC client knows this panel's callback only) and its own panel on
 * PUBLIC_URL, next to the shared stack of the other specs. Ports: `E2E_SETUP_PORT` (API), +1 (panel), +2 (provider).
 */
const base = Number(process.env.E2E_SETUP_PORT ?? 3110);
export const setupPorts = { api: base, admin: base + 1, idp: base + 2 };
export const setupUrls = { api: `http://127.0.0.1:${setupPorts.api}`, admin: `http://localhost:${setupPorts.admin}`, idp: `http://127.0.0.1:${setupPorts.idp}` };

export interface SetupStack {
  /** The setup code of the first `installation_setup_code` line of the API log, as written there. */
  readonly setupCode: string;
  stop(): Promise<void>;
}

/**
 * Collects the API's standard output and resolves with the setup code of its first `installation_setup_code` line. It rejects when the API exits first or after 60 s,
 * and `cancel` (the stack failed or stopped first) settles it and drops its timer and listeners, so no rejection is left unhandled and nothing keeps the worker alive.
 */
function readSetupCode(api: ChildProcess): { readonly code: Promise<string>; cancel(): void } {
  let cleanup = (): void => undefined;
  const code = new Promise<string>((resolve, reject) => {
    let seen = '';
    const onData = (chunk: Buffer): void => {
      seen = (seen + chunk.toString('utf8')).slice(-20_000);
      const found = /installation_setup_code setupCode=([0-9A-Z-]+)/.exec(seen);
      if (found?.[1] !== undefined) {
        cleanup();
        resolve(found[1]);
      }
    };
    const onExit = (): void => {
      cleanup();
      reject(new Error('the API exited before it wrote a setup code to its log'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('the API wrote no setup code to its log within 60 s'));
    }, 60_000);
    cleanup = () => {
      clearTimeout(timer);
      api.stdout?.off('data', onData);
      api.off('exit', onExit);
    };
    api.stdout?.on('data', onData);
    api.once('exit', onExit);
  });
  code.catch(() => undefined); // awaited later, or abandoned on a failed start: never an unhandled rejection
  return {
    code,
    cancel: () => cleanup(),
  };
}

export async function startSetupStack(): Promise<SetupStack> {
  await waitForFreePorts([setupPorts.api, setupPorts.admin, setupPorts.idp]);
  const memory = process.env.E2E_MONGODB_URI === undefined ? await MongoMemoryReplSet.create({ replSet: { count: 1 } }) : undefined;
  const mongoUri = (memory?.getUri() ?? process.env.E2E_MONGODB_URI ?? '').replace(/\/?(\?|$)/, `/tasuke_setup_${randomBytes(4).toString('hex')}$1`);
  const signingKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
  const secret = randomBytes(32).toString('base64url');
  const callback = `${setupUrls.admin}/auth/oidc/callback`;
  const children: Array<{ readonly child: ChildProcess; readonly name: string; readonly port: number }> = [];
  let setupCode: ReturnType<typeof readSetupCode> | undefined;
  const stop = async (): Promise<void> => {
    setupCode?.cancel();
    await Promise.allSettled(children.map(({ child, name, port }) => stopGroup(child, { name, port })));
    await memory?.stop();
  };
  try {
    children.push({ name: 'setup dev-idp', port: setupPorts.idp, child: start('setup dev-idp', 'dev-idp', { DEV_IDP_PORT: String(setupPorts.idp), DEV_IDP_OIDC_CLIENTS: JSON.stringify([{ clientId: oidcProvider.clientId, secret, redirectUris: [callback] }]) }) });
    await waitFor('setup dev-idp', `${setupUrls.idp}/oidc/.well-known/openid-configuration`);
    const api = start(
      'setup api',
      'api',
      {
        PORT: String(setupPorts.api),
        MONGODB_URI: mongoUri,
        NO_COLOR: '1',
        PUBLIC_URL: setupUrls.admin,
        // No redirectUris: the API derives the panel's callback from PUBLIC_URL (ADR-0052 §2).
        AGENT_IDENTITY_PROVIDERS: JSON.stringify([{ kind: 'OIDC', name: oidcProvider.name, displayName: oidcProvider.label, issuer: `${setupUrls.idp}/oidc`, clientId: oidcProvider.clientId, clientSecretVariable: 'E2E_OIDC_CLIENT_SECRET' }]),
        E2E_OIDC_CLIENT_SECRET: secret,
        SECRET_SEALING_KEYS: `e2e:${randomBytes(32).toString('base64')}`,
        SECRET_SEALING_ACTIVE_KEY_ID: 'e2e',
        AGENT_TOKEN_SIGNING_KEY: signingKey,
        AGENT_TOKEN_KEY_ID: 'e2e-key',
        AGENT_SESSION_TOKEN_SECRET: randomBytes(32).toString('hex'),
        TRUSTED_PROXIES: 'loopback',
      },
      'pipe',
    );
    children.push({ name: 'setup api', port: setupPorts.api, child: api });
    setupCode = readSetupCode(api);
    children.push({
      name: 'setup admin',
      port: setupPorts.admin,
      child: start('setup admin', 'admin', {
        PORT: String(setupPorts.admin),
        NUXT_SESSION_PASSWORD: randomBytes(32).toString('hex'),
        NUXT_TASUKE_API_URL: setupUrls.api,
        PUBLIC_URL: setupUrls.admin, // no NUXT_PANEL_ORIGIN: one address for the API and the panel
        NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: oidcProvider.name, label: oidcProvider.label, kind: 'OIDC' }]),
      }),
    });
    await Promise.all([waitFor('setup api', `${setupUrls.api}/v1/health`), waitFor('setup admin', `${setupUrls.admin}/api/auth/providers`)]);
    return { setupCode: await setupCode.code, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
