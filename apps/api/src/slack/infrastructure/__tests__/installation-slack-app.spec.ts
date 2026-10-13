import { describe, expect, it } from 'vitest';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { InstallationSlackApp, SLACK_APP_TOKEN_CONTEXT, SLACK_BOT_TOKEN_CONTEXT } from '../installation-slack-app.js';
import type { StoredSlackApp, StoredSlackAppStore } from '../installation-slack-app.js';

const AT = new Date('2026-10-13T12:00:00.000Z');
const WORKSPACE = { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' };

class MemoryStore implements StoredSlackAppStore {
  stored: StoredSlackApp | undefined;
  failing = false;
  get(): Promise<StoredSlackApp | undefined> {
    return this.failing ? Promise.reject(new Error('down')) : Promise.resolve(this.stored);
  }
  put(app: StoredSlackApp): Promise<void> {
    this.stored = app;
    return Promise.resolve();
  }
  delete(): Promise<void> {
    this.stored = undefined;
    return Promise.resolve();
  }
}

const sealed = (context: string, value: string): SealedSecret => `sealed(${context})${value}` as SealedSecret;
const aStoredApp = (bot = 'xoxb-1', app = 'xapp-1'): StoredSlackApp => ({ botToken: sealed(SLACK_BOT_TOKEN_CONTEXT, bot), appToken: sealed(SLACK_APP_TOKEN_CONTEXT, app), workspace: WORKSPACE, connectedAt: AT });
const make = (options: { enabled?: boolean; sealer?: FakeSecretSealer } = {}) => {
  const store = new MemoryStore();
  const app = new InstallationSlackApp({ store, sealer: options.sealer ?? new FakeSecretSealer(), enabled: options.enabled ?? true });
  return { store, app };
};

/** ADR-0054 §3: the Slack app of a self-hosted installation, its two tokens sealed in the directory, unsealed in memory only. */
describe('the Slack app of the installation', () => {
  it('is not connected until tokens are stored, then is, its tokens unsealed for the adapters only', async () => {
    const { store, app } = make();
    expect(app.current()).toBeUndefined();
    expect(app.tokens()).toBeUndefined();

    store.stored = aStoredApp();
    await app.reload();

    expect(app.current()).toEqual({ workspace: WORKSPACE, connectedAt: AT });
    expect(app.tokens()).toEqual({ botToken: 'xoxb-1', appToken: 'xapp-1' });
  });

  it('seals each token for its own purpose, stores them and uses them at once', async () => {
    const { store, app } = make();

    expect((await app.save({ botToken: 'xoxb-new', appToken: 'xapp-new' }, WORKSPACE, AT)).isOk()).toBe(true);

    expect(store.stored).toEqual(aStoredApp('xoxb-new', 'xapp-new'));
    expect(app.tokens()).toEqual({ botToken: 'xoxb-new', appToken: 'xapp-new' });
  });

  it('stores nothing without a master key', async () => {
    const { store, app } = make({ sealer: new FakeSecretSealer(false) });

    expect(app.canSeal()).toBe(false);
    expect((await app.save({ botToken: 'xoxb-new', appToken: 'xapp-new' }, WORKSPACE, AT)).isErr()).toBe(true);
    expect(store.stored).toBeUndefined();
  });

  it('forgets the tokens on removal', async () => {
    const { store, app } = make();
    await app.save({ botToken: 'xoxb-new', appToken: 'xapp-new' }, WORKSPACE, AT);

    await app.remove();

    expect(store.stored).toBeUndefined();
    expect(app.current()).toBeUndefined();
  });

  it('tells its listeners when the tokens change (saved here, saved by another replica, removed), and only then', async () => {
    const { store, app } = make();
    let changes = 0;
    app.onChange(() => (changes += 1));

    await app.save({ botToken: 'xoxb-a', appToken: 'xapp-a' }, WORKSPACE, AT);
    await app.reload();
    store.stored = aStoredApp('xoxb-b', 'xapp-b');
    await app.reload();
    await app.remove();

    expect(changes).toBe(3);
  });

  it('keeps the tokens it had when the store cannot be read', async () => {
    const { store, app } = make();
    store.stored = aStoredApp();
    await app.reload();
    store.failing = true;

    await expect(app.reload()).rejects.toThrow('down');
    expect(app.tokens()).toEqual({ botToken: 'xoxb-1', appToken: 'xapp-1' });
  });

  it('never uses stored tokens in hosted mode (a hosted Slack app needs an ADR of its own, ADR-0054 §7)', async () => {
    const { store, app } = make({ enabled: false });
    store.stored = aStoredApp();
    await app.reload();

    expect(app.current()).toBeUndefined();
    await expect(app.save({ botToken: 'xoxb-a', appToken: 'xapp-a' }, WORKSPACE, AT)).rejects.toThrow();
  });
});
