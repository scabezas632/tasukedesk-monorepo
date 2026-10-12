import { generateKeyPairSync, randomBytes } from 'node:crypto';

/** The keys an installation generates (ADR-0052), freshly made: well-formed, never real. */
export function generatedKeys(): Record<string, string> {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString().trim();
  return {
    AGENT_TOKEN_SIGNING_KEY: pem.replaceAll('\n', '\\n'),
    AGENT_TOKEN_KEY_ID: 'generated-1',
    AGENT_SESSION_TOKEN_SECRET: randomBytes(32).toString('hex'),
    SECRET_SEALING_KEYS: `k1:${randomBytes(32).toString('base64')}`,
    SECRET_SEALING_ACTIVE_KEY_ID: 'k1',
  };
}

/** A complete single-mode environment with one Google Workspace provider and PUBLIC_URL, as the chart and the Compose kit give the API. */
export function installationEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {
    MONGODB_URI: 'mongodb://tasuke:s3cr3t-password@mongo:27017/tasuke?replicaSet=rs0&authSource=admin',
    PUBLIC_URL: 'https://desk.example.com',
    TRUSTED_PROXIES: '172.30.70.0/24',
    AGENT_IDENTITY_PROVIDERS: JSON.stringify([
      { kind: 'GOOGLE_WORKSPACE', name: 'google', clientId: 'example.apps.googleusercontent.com', clientSecretVariable: 'GOOGLE_CLIENT_SECRET', allowedDomains: ['example.com'] },
    ]),
    GOOGLE_CLIENT_SECRET: 'google-client-secret-value',
    ...generatedKeys(),
    ...overrides,
  };
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}
