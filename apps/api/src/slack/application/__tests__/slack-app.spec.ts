import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { InvalidSlackTokensError, SlackTokensRejectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackAppSettings, SlackTokenVerifier, SlackTokens, SlackWorkspace } from '../ports/slack-app.js';
import { ConnectSlackApp, DisconnectSlackApp, GetSlackApp } from '../slack-app.js';
import { SLACK_APP_MANIFEST } from '../slack-app-manifest.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000a1', role: 'PRODUCT_ADMIN' }] };
const NOW = new Date('2026-10-13T12:00:00.000Z');
const BOT = 'xoxb-1111-2222-CANARYBOT';
const APP = 'xapp-1-A111-3333-CANARYAPP';
const WORKSPACE: SlackWorkspace = { teamId: 'T0001', teamName: 'Acme', botUserId: 'U0BOT' };

class FakeSettings implements SlackAppSettings {
  connected: { workspace: SlackWorkspace; connectedAt: Date } | undefined;
  sealing = true;
  saved: Array<{ tokens: SlackTokens; workspace: SlackWorkspace; at: Date }> = [];
  removed = 0;
  current = () => this.connected;
  canSeal = () => this.sealing;
  save(tokens: SlackTokens, workspace: SlackWorkspace, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>> {
    if (!this.sealing) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.saved.push({ tokens, workspace, at });
    this.connected = { workspace, connectedAt: at };
    return Promise.resolve(Ok(undefined));
  }
  remove(): Promise<void> {
    this.removed += 1;
    this.connected = undefined;
    return Promise.resolve();
  }
}

class FakeVerifier implements SlackTokenVerifier {
  bot: Result<SlackWorkspace, SlackTokensRejectedError | SlackUnavailableError> = Ok(WORKSPACE);
  app: Result<void, SlackTokensRejectedError | SlackUnavailableError> = Ok(undefined);
  calls: string[] = [];
  verifyBotToken(token: string) {
    this.calls.push(`bot:${token}`);
    return Promise.resolve(this.bot);
  }
  verifyAppToken(token: string) {
    this.calls.push(`app:${token}`);
    return Promise.resolve(this.app);
  }
}

/** ADR-0054 §3: the Slack app of a self-hosted installation, its two tokens pasted in the «Instalación» page, validated, sealed and never shown again. */
describe('the Slack app from the panel', () => {
  let settings: FakeSettings;
  let verifier: FakeVerifier;
  let connect: ConnectSlackApp;
  let get: GetSlackApp;
  let disconnect: DisconnectSlackApp;

  beforeEach(() => {
    settings = new FakeSettings();
    verifier = new FakeVerifier();
    connect = new ConnectSlackApp(settings, verifier, new FakeClock(NOW));
    get = new GetSlackApp(settings);
    disconnect = new DisconnectSlackApp(settings);
  });

  it('reads as not connected, with the manifest to create the app from, before any token is saved', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ connected: false, workspace: null, connectedAt: null, sealingAvailable: true, manifest: SLACK_APP_MANIFEST });
  });

  it('validates both tokens with Slack, seals them and answers the connected workspace, never a token', async () => {
    const connected = expectOk(await connect.execute({ actor: admin, botToken: ` ${BOT} `, appToken: APP }));

    expect(connected).toEqual({ workspace: WORKSPACE });
    expect(verifier.calls).toEqual([`bot:${BOT}`, `app:${APP}`]);
    expect(settings.saved).toEqual([{ tokens: { botToken: BOT, appToken: APP }, workspace: WORKSPACE, at: NOW }]);
    const view = expectOk(await get.execute({ actor: admin }));
    expect(view).toMatchObject({ connected: true, workspace: WORKSPACE, connectedAt: NOW });
    expect(JSON.stringify(view)).not.toContain('CANARY');
  });

  it.each([
    ['a bot token that is not one (xoxb-)', { botToken: 'xoxp-user-token', appToken: APP }, 'botToken'],
    ['an app-level token that is not one (xapp-)', { botToken: BOT, appToken: 'xoxb-swapped' }, 'appToken'],
    ['a token with a space inside', { botToken: 'xoxb-has space', appToken: APP }, 'botToken'],
    ['an endless token', { botToken: `xoxb-${'a'.repeat(300)}`, appToken: APP }, 'botToken'],
  ])('refuses %s before asking Slack, naming the field only', async (_, tokens, field) => {
    const error = expectErr(await connect.execute({ actor: admin, ...tokens }), InvalidSlackTokensError);

    expect(error.field).toBe(field);
    expect(error.message).not.toContain('xox');
    expect(verifier.calls).toEqual([]);
    expect(settings.saved).toEqual([]);
  });

  it('refuses tokens Slack rejects, and stores nothing', async () => {
    verifier.app = Err(new SlackTokensRejectedError('appToken'));

    expect(expectErr(await connect.execute({ actor: admin, botToken: BOT, appToken: APP }), SlackTokensRejectedError).field).toBe('appToken');
    expect(settings.saved).toEqual([]);
  });

  it('answers that Slack could not be reached, and stores nothing', async () => {
    verifier.bot = Err(new SlackUnavailableError());

    expectErr(await connect.execute({ actor: admin, botToken: BOT, appToken: APP }), SlackUnavailableError);
    expect(verifier.calls).toEqual([`bot:${BOT}`]);
    expect(settings.saved).toEqual([]);
  });

  it('cannot keep the tokens without a master key, and says so before asking Slack', async () => {
    settings.sealing = false;

    expectErr(await connect.execute({ actor: admin, botToken: BOT, appToken: APP }), SecretSealingNotConfiguredError);
    expect(verifier.calls).toEqual([]);
    expect(expectOk(await get.execute({ actor: admin })).sealingAvailable).toBe(false);
  });

  it('removes the tokens: Slack is off again (ADR-0037), and removing twice is the same', async () => {
    expectOk(await connect.execute({ actor: admin, botToken: BOT, appToken: APP }));

    expectOk(await disconnect.execute({ actor: admin }));
    expectOk(await disconnect.execute({ actor: admin }));

    expect(expectOk(await get.execute({ actor: admin })).connected).toBe(false);
  });

  it.each([
    ['a product administrator', productAdmin],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } satisfies ActorRef],
  ])('is the organization administrator only: %s is refused everything', async (_, actor) => {
    expectErr(await get.execute({ actor }), InsufficientRoleError);
    expectErr(await connect.execute({ actor, botToken: BOT, appToken: APP }), InsufficientRoleError);
    expectErr(await disconnect.execute({ actor }), InsufficientRoleError);
    expect(verifier.calls).toEqual([]);
    expect(settings.removed).toBe(0);
  });
});
