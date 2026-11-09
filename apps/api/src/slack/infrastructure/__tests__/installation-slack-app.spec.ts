import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryInstallationSlackAppStore } from '../../../../test/fakes/in-memory-installation-slack-app-store.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { SlackNotConnectedError } from '../../domain/slack.errors.js';
import { InstallationSlackApp, SLACK_APP_TOKEN_CONTEXT, SLACK_BOT_TOKEN_CONTEXT, SLACK_SIGNING_SECRET_CONTEXT } from '../installation-slack-app.js';
import type { StoredSlackApp } from '../installation-slack-app.js';

const AT = new Date('2026-10-13T12:00:00.000Z');
const WORKSPACE = { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' };

const sealed = (context: string, value: string): SealedSecret => `sealed(${context})${value}` as SealedSecret;
const aStoredApp = (bot = 'xoxb-1', app = 'xapp-1'): StoredSlackApp => ({ botToken: sealed(SLACK_BOT_TOKEN_CONTEXT, bot), appToken: sealed(SLACK_APP_TOKEN_CONTEXT, app), workspace: WORKSPACE, connectedAt: AT });
const make = (options: { enabled?: boolean; sealer?: FakeSecretSealer; reloadMs?: number } = {}) => {
  const store = new InMemoryInstallationSlackAppStore();
  const logger = new FakeAppLogger();
  const app = new InstallationSlackApp({ store, sealer: options.sealer ?? new FakeSecretSealer(), enabled: options.enabled ?? true, logger, ...(options.reloadMs === undefined ? {} : { reloadMs: options.reloadMs }) });
  return { store, app, logger };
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

  describe('when something around it fails', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('still tells every other listener, and the save still succeeds, when one listener throws', async () => {
      const { store, app, logger } = make();
      let heard = 0;
      app.onChange(() => {
        throw new Error('listener down');
      });
      app.onChange(() => (heard += 1));

      expect((await app.save({ botToken: 'xoxb-a', appToken: 'xapp-a' }, WORKSPACE, AT)).isOk()).toBe(true);

      expect(heard).toBe(1);
      expect(store.stored).toEqual(aStoredApp('xoxb-a', 'xapp-a'));
      expect(logger.warnings).toEqual([{ event: 'slack_app_listener_failed', fields: { error: 'Error' } }]);
    });

    it('uses what it just saved at once, even when the store cannot be read back', async () => {
      const { store, app } = make();
      store.failing = true;

      expect((await app.save({ botToken: 'xoxb-a', appToken: 'xapp-a' }, WORKSPACE, AT)).isOk()).toBe(true);
      expect(app.tokens()).toEqual({ botToken: 'xoxb-a', appToken: 'xapp-a' });
    });

    it('never lets an older read that answers last replace what was saved since', async () => {
      const { store, app } = make();
      store.stored = aStoredApp('xoxb-old', 'xapp-old');
      let answer: (value: StoredSlackApp | undefined) => void = () => undefined;
      const slow = vi.spyOn(store, 'get').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      const timerRead = app.reload();

      await app.save({ botToken: 'xoxb-new', appToken: 'xapp-new' }, WORKSPACE, AT);
      answer(aStoredApp('xoxb-old', 'xapp-old'));
      await timerRead;

      expect(slow).toHaveBeenCalled();
      expect(app.tokens()).toEqual({ botToken: 'xoxb-new', appToken: 'xapp-new' });
    });

    it('reads the store again every reloadMs (another replica\'s save) until it is destroyed', async () => {
      vi.useFakeTimers();
      const { store, app } = make({ reloadMs: 1_000 });
      await app.onModuleInit();
      expect(app.tokens()).toBeUndefined();

      store.stored = aStoredApp('xoxb-b', 'xapp-b');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(app.tokens()).toEqual({ botToken: 'xoxb-b', appToken: 'xapp-b' });

      app.onModuleDestroy();
      store.stored = undefined;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(app.tokens()).toEqual({ botToken: 'xoxb-b', appToken: 'xapp-b' });
    });
  });
});

/** ADR-0077 §5: the signing secret, sealed for its own purpose next to the tokens, is what lets the Slackbot gate verify a request. */
describe('the signing secret of the installation app', () => {
  const SECRET = '0123456789abcdef0123456789abcdef';

  it('is sealed for its own purpose, kept with the app and in use at once, for the Slackbot gate only', async () => {
    const { store, app } = make();
    await app.save({ botToken: 'xoxb-1', appToken: 'xapp-1' }, WORKSPACE, AT);
    expect(app.slackbot()).toBeUndefined();

    expect((await app.saveSigningSecret(SECRET)).isOk()).toBe(true);

    expect(store.stored).toEqual({ ...aStoredApp(), signingSecret: sealed(SLACK_SIGNING_SECRET_CONTEXT, SECRET) });
    expect(app.slackbot()).toEqual({ teamId: WORKSPACE.teamId, signingSecret: SECRET });
    expect(app.current()).toEqual({ workspace: WORKSPACE, connectedAt: AT });
  });

  it('is read back from the store, as another replica saved it', async () => {
    const { store, app } = make();
    store.stored = { ...aStoredApp(), signingSecret: sealed(SLACK_SIGNING_SECRET_CONTEXT, SECRET) };

    await app.reload();

    expect(app.slackbot()).toEqual({ teamId: WORKSPACE.teamId, signingSecret: SECRET });
  });

  it('is refused as no app connected, never a thrown fault, where the installation uses no Slack app saved from the panel (hosted mode)', async () => {
    const { store, app } = make({ enabled: false });

    expect((await app.saveSigningSecret(SECRET)).unwrapErr()).toBeInstanceOf(SlackNotConnectedError);
    expect(store.stored).toBeUndefined();
  });

  it('cannot be kept without a connected app', async () => {
    const { store, app } = make();

    expect((await app.saveSigningSecret(SECRET)).isErr()).toBe(true);
    expect(store.stored).toBeUndefined();
  });

  it('survives new tokens of the same workspace and is forgotten for another workspace or on removal', async () => {
    const { store, app } = make();
    await app.save({ botToken: 'xoxb-1', appToken: 'xapp-1' }, WORKSPACE, AT);
    await app.saveSigningSecret(SECRET);

    await app.save({ botToken: 'xoxb-2', appToken: 'xapp-2' }, WORKSPACE, AT);
    expect(app.slackbot()?.signingSecret).toBe(SECRET);
    expect(store.stored?.signingSecret).toBe(sealed(SLACK_SIGNING_SECRET_CONTEXT, SECRET));

    await app.save({ botToken: 'xoxb-3', appToken: 'xapp-3' }, { ...WORKSPACE, teamId: 'T0OTHER' }, AT);
    expect(app.slackbot()).toBeUndefined();
    expect(store.stored?.signingSecret).toBeUndefined();

    await app.saveSigningSecret(SECRET);
    await app.remove();
    expect(app.slackbot()).toBeUndefined();
  });
});
