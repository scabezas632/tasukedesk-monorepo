import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { InvalidSlackTokensError, SlackNotConnectedError, SlackTokensRejectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackAppSettings, SlackTokenVerifier, SlackTokens, SlackWorkspace } from '../ports/slack-app.js';
import { ConnectSlackApp, DisconnectSlackApp, GetSlackApp, SetSlackSigningSecret } from '../slack-app.js';
import { SLACK_APP_MANIFEST, slackAppManifest } from '../slack-app-manifest.js';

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
  signingSecretSaved = false;
  hasSigningSecret = () => this.signingSecretSaved;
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
  signingSecrets: string[] = [];
  /** What the store holds, which can be ahead of this replica's `current()`; follows `connected` unless a test sets it. */
  storedConnected: boolean | undefined;
  saveSigningSecret(secret: string): Promise<Result<void, SecretSealingNotConfiguredError | SlackNotConnectedError>> {
    if (!this.sealing) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    if (!(this.storedConnected ?? this.connected !== undefined)) return Promise.resolve(Err(new SlackNotConnectedError()));
    this.signingSecrets.push(secret);
    return Promise.resolve(Ok(undefined));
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
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ connected: false, workspace: null, connectedAt: null, sealingAvailable: true, signingSecretSaved: false, manifest: SLACK_APP_MANIFEST });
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

  it('says whether a signing secret is saved, never the secret (ADR-0077 §5)', async () => {
    settings.connected = { workspace: WORKSPACE, connectedAt: NOW };
    settings.signingSecretSaved = true;

    const view = expectOk(await get.execute({ actor: admin }));

    expect(view.signingSecretSaved).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/[0-9a-f]{32}/);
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

/** ADR-0077 §5: the signing secret is pasted in «Instalación › Slack» and kept sealed like the tokens; without it Slackbot cannot be verified. */
describe('the signing secret of the Slack app', () => {
  const SECRET = '8f742231b10e8888abcd99eeefff85a5';
  let settings: FakeSettings;
  let set: SetSlackSigningSecret;

  beforeEach(() => {
    settings = new FakeSettings();
    settings.connected = { workspace: WORKSPACE, connectedAt: NOW };
    set = new SetSlackSigningSecret(settings);
  });

  it('keeps the secret of a connected app, trimmed', async () => {
    expectOk(await set.execute({ actor: admin, signingSecret: ` ${SECRET.toUpperCase()} ` }));

    expect(settings.signingSecrets).toEqual([SECRET]);
  });

  it.each([
    ['one that is not hexadecimal', 'not-a-signing-secret-zzzzzzzzzzzz'],
    ['one too short', 'abc123'],
    ['a token pasted in the wrong field', BOT],
  ])('refuses %s naming the field only', async (_, signingSecret) => {
    const error = expectErr(await set.execute({ actor: admin, signingSecret }), InvalidSlackTokensError);

    expect(error.field).toBe('signingSecret');
    expect(error.message).not.toContain(signingSecret);
    expect(settings.signingSecrets).toEqual([]);
  });

  it('needs a connected app and a master key', async () => {
    settings.connected = undefined;
    expectErr(await set.execute({ actor: admin, signingSecret: SECRET }), SlackNotConnectedError);
    settings.sealing = false;
    expectErr(await set.execute({ actor: admin, signingSecret: SECRET }), SecretSealingNotConfiguredError);
  });

  it('asks the store whether an app is connected, not what this replica last read (another replica may have connected it)', async () => {
    settings.connected = undefined;
    settings.storedConnected = true;

    expectOk(await set.execute({ actor: admin, signingSecret: SECRET }));
    expect(settings.signingSecrets).toEqual([SECRET]);
  });

  it('is the organization administrator only', async () => {
    expectErr(await set.execute({ actor: productAdmin, signingSecret: SECRET }), InsufficientRoleError);
    expect(settings.signingSecrets).toEqual([]);
  });
});

/** ADR-0077 §7: the manifest shows the MCP server and `mcp:connect` only while Slackbot is enabled, with the URL filled in. */
describe('the manifest with the Slackbot MCP server', () => {
  it('adds mcp:connect and the mcp_servers block only while Slackbot is enabled', async () => {
    const url = 'https://desk.example.com/v1/mcp/slack';
    const settings = new FakeSettings();
    const on = expectOk(await new GetSlackApp(settings, () => Promise.resolve(url)).execute({ actor: admin }));
    const off = expectOk(await new GetSlackApp(settings, () => Promise.resolve(undefined)).execute({ actor: admin }));

    expect(on.manifest).toBe(slackAppManifest({ mcpServerUrl: url }));
    expect(off.manifest).toBe(SLACK_APP_MANIFEST);
  });
});
