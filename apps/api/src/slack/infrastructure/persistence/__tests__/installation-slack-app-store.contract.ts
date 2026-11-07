import { beforeEach, expect, it } from 'vitest';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { StoredSlackAppStore, StoredSlackAppTokens } from '../../installation-slack-app.js';

const AT = new Date('2026-11-07T10:00:00.000Z');
const WORKSPACE = { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' };
const SECRET = 'sealed-signing-secret' as SealedSecret;
const OTHER_SECRET = 'sealed-other-signing-secret' as SealedSecret;

const tokens = (n: number, teamId = WORKSPACE.teamId): StoredSlackAppTokens => ({
  botToken: `sealed-bot-${n}` as SealedSecret,
  appToken: `sealed-app-${n}` as SealedSecret,
  workspace: { ...WORKSPACE, teamId },
  connectedAt: AT,
});

/**
 * ADR-0054 §3 and ADR-0077 §5: the one stored Slack app of the installation. The tokens and the signing secret are written separately, each touching its own
 * fields only, so a token save and a secret save that race never lose each other; whether new tokens keep the secret is decided from what is stored.
 */
export function installationSlackAppStoreContract(make: () => Promise<StoredSlackAppStore>): void {
  let store: StoredSlackAppStore;

  beforeEach(async () => {
    store = await make();
  });

  it('holds no app until tokens are written, then the app as written, without a signing secret', async () => {
    expect(await store.get()).toBeUndefined();

    expect(await store.putTokens(tokens(1))).toEqual(tokens(1));
    expect(await store.get()).toEqual(tokens(1));
  });

  it('keeps no signing secret without an app', async () => {
    expect(await store.putSigningSecret(SECRET)).toBeUndefined();
    expect(await store.get()).toBeUndefined();
  });

  it('writes the signing secret next to the tokens it finds, changing nothing else', async () => {
    await store.putTokens(tokens(1));

    expect(await store.putSigningSecret(SECRET)).toEqual({ ...tokens(1), signingSecret: SECRET });
    expect(await store.putSigningSecret(OTHER_SECRET)).toEqual({ ...tokens(1), signingSecret: OTHER_SECRET });
    expect(await store.get()).toEqual({ ...tokens(1), signingSecret: OTHER_SECRET });
  });

  it('keeps the stored signing secret for new tokens of the same workspace and drops it for another workspace', async () => {
    await store.putTokens(tokens(1));
    await store.putSigningSecret(SECRET);

    expect(await store.putTokens(tokens(2))).toEqual({ ...tokens(2), signingSecret: SECRET });
    expect(await store.get()).toEqual({ ...tokens(2), signingSecret: SECRET });

    expect(await store.putTokens(tokens(3, 'T0OTHER'))).toEqual(tokens(3, 'T0OTHER'));
    expect(await store.get()).toEqual(tokens(3, 'T0OTHER'));
  });

  it('loses neither write when a token save and a signing secret save race', async () => {
    await store.putTokens(tokens(0));
    for (let round = 1; round <= 10; round += 1) {
      const secret = `sealed-signing-secret-${round}` as SealedSecret;
      const writes = round % 2 === 0 ? [store.putTokens(tokens(round)), store.putSigningSecret(secret)] : [store.putSigningSecret(secret), store.putTokens(tokens(round))];
      await Promise.all(writes);

      expect(await store.get()).toEqual({ ...tokens(round), signingSecret: secret });
    }
  });

  it('forgets the app and its signing secret on removal', async () => {
    await store.putTokens(tokens(1));
    await store.putSigningSecret(SECRET);

    await store.delete();

    expect(await store.get()).toBeUndefined();
    expect(await store.putSigningSecret(SECRET)).toBeUndefined();
  });
}
