import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { InstallationSlackApp } from '../../installation-slack-app.js';
import { INSTALLATION_SLACK_APP_COLLECTION, installationSlackAppModelOf, MongoInstallationSlackAppStore } from '../installation-slack-app.store.js';
import { installationSlackAppStoreContract } from './installation-slack-app-store.contract.js';

const AT = new Date('2026-11-07T10:00:00.000Z');
const WORKSPACE = { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' };
const SECRET = '0123456789abcdef0123456789abcdef';

describe('MongoInstallationSlackAppStore', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.directory.collection(INSTALLATION_SLACK_APP_COLLECTION).deleteMany({});
  });

  installationSlackAppStoreContract(() => Promise.resolve(new MongoInstallationSlackAppStore(installationSlackAppModelOf(db.directory))));

  /** Two replicas of the API over the same directory: each one's snapshot can be stale, the stored document decides (ADR-0077 §5). */
  describe('behind two replicas of the installation app', () => {
    const replicas = () => {
      const store = new MongoInstallationSlackAppStore(installationSlackAppModelOf(db.directory));
      const sealer = new FakeSecretSealer();
      return { store, a: new InstallationSlackApp({ store, sealer, enabled: true }), b: new InstallationSlackApp({ store, sealer, enabled: true }) };
    };

    it('keeps a signing secret saved on one replica when the other, which never saw it, saves new tokens of the same workspace', async () => {
      const { a, b } = replicas();
      await a.save({ botToken: 'xoxb-1', appToken: 'xapp-1' }, WORKSPACE, AT);
      await b.reload();

      expect((await a.saveSigningSecret(SECRET)).isOk()).toBe(true);
      await b.save({ botToken: 'xoxb-2', appToken: 'xapp-2' }, WORKSPACE, AT);

      expect(b.slackbot()).toEqual({ teamId: WORKSPACE.teamId, signingSecret: SECRET });
      await a.reload();
      expect(a.slackbot()).toEqual({ teamId: WORKSPACE.teamId, signingSecret: SECRET });
      expect(a.tokens()).toEqual({ botToken: 'xoxb-2', appToken: 'xapp-2' });
    });

    it('drops the signing secret when the other replica saves the tokens of another workspace', async () => {
      const { a, b } = replicas();
      await a.save({ botToken: 'xoxb-1', appToken: 'xapp-1' }, WORKSPACE, AT);
      await a.saveSigningSecret(SECRET);

      await b.save({ botToken: 'xoxb-2', appToken: 'xapp-2' }, { ...WORKSPACE, teamId: 'T0OTHER' }, AT);

      expect(b.slackbot()).toBeUndefined();
      await a.reload();
      expect(a.slackbot()).toBeUndefined();
    });

    it('loses neither the new tokens nor the signing secret when a token save lands while a secret save is under way', async () => {
      const { store, a, b } = replicas();
      await a.save({ botToken: 'xoxb-1', appToken: 'xapp-1' }, WORKSPACE, AT);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      const write = store.putSigningSecret.bind(store);
      // The secret save is held right before its write; the other replica's token save lands in that instant.
      const secretWrite = vi.spyOn(store, 'putSigningSecret').mockImplementationOnce(async (sealed) => {
        await held;
        return write(sealed);
      });

      const secretSave = a.saveSigningSecret(SECRET);
      await vi.waitFor(() => expect(secretWrite).toHaveBeenCalledOnce());
      await b.save({ botToken: 'xoxb-2', appToken: 'xapp-2' }, WORKSPACE, AT);
      release();
      expect((await secretSave).isOk()).toBe(true);

      vi.restoreAllMocks();
      await a.reload();
      expect(a.tokens()).toEqual({ botToken: 'xoxb-2', appToken: 'xapp-2' });
      expect(a.slackbot()).toEqual({ teamId: WORKSPACE.teamId, signingSecret: SECRET });
    });
  });
});
