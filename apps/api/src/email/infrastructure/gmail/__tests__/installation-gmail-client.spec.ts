import { describe, expect, it } from 'vitest';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { INSTALLATION_GMAIL_CLIENT_CONTEXT, InstallationGmailClient } from '../installation-gmail-client.js';
import type { StoredGmailClient, StoredGmailClientStore } from '../installation-gmail-client.js';

const ENV = { clientId: 'env-client', clientSecret: 'env-secret', redirectUri: 'https://desk.example.com/mailboxes/callback' };
const REDIRECT = 'https://desk.example.com/mailboxes/callback';
const AT = new Date('2026-10-12T12:00:00.000Z');

class MemoryStore implements StoredGmailClientStore {
  stored: StoredGmailClient | undefined;
  failing = false;
  get(): Promise<StoredGmailClient | undefined> {
    return this.failing ? Promise.reject(new Error('down')) : Promise.resolve(this.stored);
  }
  put(client: StoredGmailClient): Promise<void> {
    this.stored = client;
    return Promise.resolve();
  }
}

const sealed = (secret: string): SealedSecret => `sealed(${INSTALLATION_GMAIL_CLIENT_CONTEXT})${secret}` as SealedSecret;
const make = (options: { env?: typeof ENV; redirectUri?: string | undefined; enabled?: boolean } = {}) => {
  const store = new MemoryStore();
  const client = new InstallationGmailClient({ env: options.env, redirectUri: 'redirectUri' in options ? options.redirectUri : REDIRECT, store, sealer: new FakeSecretSealer(), enabled: options.enabled ?? true });
  return { store, client };
};

describe('the Gmail OAuth client of the installation (ADR-0048 §2, ADR-0052 §5)', () => {
  it('is the environment\'s when GMAIL_OAUTH_* are set, whatever is stored', async () => {
    const { store, client } = make({ env: ENV });
    store.stored = { clientId: 'stored', clientSecret: sealed('s'), updatedAt: AT };
    await client.reload();

    expect(client.current()).toEqual({ ...ENV, source: 'ENVIRONMENT' });
  });

  it('is the stored one, its secret unsealed, with the redirect URI of the installation, once loaded', async () => {
    const { store, client } = make();
    expect(client.current()).toBeUndefined();

    store.stored = { clientId: 'stored-client', clientSecret: sealed('stored-secret'), updatedAt: AT };
    await client.reload();

    expect(client.current()).toEqual({ clientId: 'stored-client', clientSecret: 'stored-secret', redirectUri: REDIRECT, source: 'INSTALLATION' });
  });

  it('saves a client sealed for its purpose and uses it at once', async () => {
    const { store, client } = make();

    expect((await client.save('new-client', 'new-secret', AT)).isOk()).toBe(true);

    expect(store.stored).toEqual({ clientId: 'new-client', clientSecret: sealed('new-secret'), updatedAt: AT });
    expect(client.current()?.clientId).toBe('new-client');
  });

  it('keeps the client it had when the store cannot be read, rather than dropping every mailbox', async () => {
    const { store, client } = make();
    store.stored = { clientId: 'stored-client', clientSecret: sealed('stored-secret'), updatedAt: AT };
    await client.reload();
    store.failing = true;

    await expect(client.reload()).rejects.toThrow('down');
    expect(client.current()?.clientId).toBe('stored-client');
  });

  it.each([
    ['in hosted mode (the operator\'s client comes from the environment)', { enabled: false }],
    ['without a redirect URI to send Google to (no PUBLIC_URL)', { redirectUri: undefined }],
  ])('never uses a stored client %s', async (_, options) => {
    const { store, client } = make(options);
    store.stored = { clientId: 'stored', clientSecret: sealed('s'), updatedAt: AT };
    await client.reload();

    expect(client.current()).toBeUndefined();
  });

  it('keeps the newest read when two reads overlap: an older answer that arrives last never wins', async () => {
    const { store, client } = make();
    const answers: Array<(value: StoredGmailClient | undefined) => void> = [];
    store.get = () => new Promise((resolve) => answers.push(resolve));
    const first = client.reload();
    const second = client.reload();

    answers[1]?.({ clientId: 'newer', clientSecret: sealed('s2'), updatedAt: AT });
    await second;
    answers[0]?.({ clientId: 'older', clientSecret: sealed('s1'), updatedAt: AT });
    await first;

    expect(client.current()?.clientId).toBe('newer');
  });

  it.each([
    ['in hosted mode', { enabled: false }],
    ['without a redirect URI', { redirectUri: undefined }],
    ['while the environment provides the client', { env: ENV }],
  ])('refuses to save a client it would never use (%s): a fault, nothing stored', async (_, options) => {
    const { store, client } = make(options);

    await expect(client.save('new', 's', AT)).rejects.toThrow();
    expect(store.stored).toBeUndefined();
  });
});
