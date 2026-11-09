import { describe, expect, it } from 'vitest';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { InstallationSlackConnection } from '../installation-slack-connection.js';
import { InstallationSlackApp, SLACK_APP_TOKEN_CONTEXT, SLACK_BOT_TOKEN_CONTEXT, SLACK_SIGNING_SECRET_CONTEXT } from '../installation-slack-app.js';
import type { StoredSlackApp, StoredSlackAppStore } from '../installation-slack-app.js';

const stored: StoredSlackApp = {
  botToken: `sealed(${SLACK_BOT_TOKEN_CONTEXT})xoxb-1` as SealedSecret,
  appToken: `sealed(${SLACK_APP_TOKEN_CONTEXT})xapp-1` as SealedSecret,
  workspace: { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' },
  connectedAt: new Date('2026-11-07T10:00:00.000Z'),
};

/** A store holding `app` until it is deleted. */
const storeWith = (initial: StoredSlackApp | undefined): StoredSlackAppStore => {
  let app = initial;
  return {
    get: () => Promise.resolve(app),
    putTokens: () => Promise.reject(new Error('not written here')),
    putSigningSecret: () => Promise.resolve(app),
    delete: () => {
      app = undefined;
      return Promise.resolve();
    },
  };
};

const connectionOf = async (options: { readonly enabled: boolean; readonly app: StoredSlackApp | undefined }) => {
  const app = new InstallationSlackApp({ store: storeWith(options.app), sealer: new FakeSecretSealer(), enabled: options.enabled });
  await app.reload();
  return { app, connection: new InstallationSlackConnection(app) };
};

/** ADR-0077 §8: the installation's `SlackConnection`, read from the stored Slack app on every answer, the one its adapters use. */
describe('InstallationSlackConnection', () => {
  it('is connected while the installation holds the tokens of a Slack app, and not once they are removed', async () => {
    const { app, connection } = await connectionOf({ enabled: true, app: stored });
    expect(await connection.isConnected()).toBe(true);

    await app.remove();

    expect(await connection.isConnected()).toBe(false);
  });

  it('is not connected without a Slack app', async () => {
    expect(await (await connectionOf({ enabled: true, app: undefined })).connection.isConnected()).toBe(false);
  });

  it('is never connected in hosted mode, whatever the directory holds (ADR-0054 §7)', async () => {
    expect(await (await connectionOf({ enabled: false, app: stored })).connection.isConnected()).toBe(false);
  });

  it('reads the stored app, not this replica’s snapshot: a signing secret saved through another replica counts at once (R3-replica-stale-secret-flag)', async () => {
    let held: StoredSlackApp | undefined = stored;
    const store: StoredSlackAppStore = { ...storeWith(undefined), get: () => Promise.resolve(held) };
    const app = new InstallationSlackApp({ store, sealer: new FakeSecretSealer(), enabled: true });
    await app.reload();
    const connection = new InstallationSlackConnection(app);
    expect(await connection.hasSigningSecret()).toBe(false);

    held = { ...stored, signingSecret: `sealed(${SLACK_SIGNING_SECRET_CONTEXT})${'a'.repeat(32)}` as SealedSecret }; // saved by another replica
    expect(await connection.hasSigningSecret()).toBe(true);
    expect(app.slackbot()?.signingSecret).toBe('a'.repeat(32)); // this replica's snapshot follows the store too

    held = undefined; // Slack disconnected through another replica
    expect([await connection.isConnected(), await connection.hasSigningSecret()]).toEqual([false, false]);
  });

  it('has the signing secret only while the connected app keeps one (ADR-0077 §5)', async () => {
    expect(await (await connectionOf({ enabled: true, app: stored })).connection.hasSigningSecret()).toBe(false);
    const withSecret = { ...stored, signingSecret: `sealed(${SLACK_SIGNING_SECRET_CONTEXT})${'a'.repeat(32)}` as SealedSecret };
    const { app, connection } = await connectionOf({ enabled: true, app: withSecret });
    expect(await connection.hasSigningSecret()).toBe(true);

    await app.remove();

    expect(await connection.hasSigningSecret()).toBe(false);
  });
});
