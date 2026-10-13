import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { ConfigureGmailClient, GetGmailClient } from '../gmail-client.js';
import { GmailClientMailboxesNotDisconnectedError, GmailClientManagedByEnvironmentError, GmailRedirectUriUnknownError, InvalidGmailClientDataError } from '../installation.errors.js';
import type { ConnectedMailboxes, GmailClientSettings } from '../ports/gmail-client.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false };
const NOW = new Date('2026-10-12T12:00:00.000Z');
const REDIRECT = 'https://desk.example.com/mailboxes/callback';

class FakeSettings implements GmailClientSettings {
  client: { source: 'ENVIRONMENT' | 'INSTALLATION'; clientId: string } | undefined;
  redirect: string | undefined = REDIRECT;
  sealing = true;
  saved: Array<[string, string, Date]> = [];
  current = () => this.client;
  redirectUri = () => this.redirect;
  canSeal = () => this.sealing;
  save(clientId: string, clientSecret: string, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>> {
    if (!this.sealing) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.saved.push([clientId, clientSecret, at]);
    this.client = { source: 'INSTALLATION', clientId };
    return Promise.resolve(Ok(undefined));
  }
}

class FakeMailboxes implements ConnectedMailboxes {
  connected = 0;
  /** How many of the connected ones refuse to be disconnected (a concurrent change of the mailbox). */
  stuck = 0;
  log: string[] = [];
  count = () => Promise.resolve(this.connected);
  disconnectAll(): Promise<{ disconnected: number; failed: number }> {
    this.log.push('disconnect');
    const failed = Math.min(this.stuck, this.connected);
    const disconnected = this.connected - failed;
    this.connected = failed;
    return Promise.resolve({ disconnected, failed });
  }
}

/** ADR-0052 §5: the Gmail OAuth client of a self-hosted installation, saved from the panel; the environment wins. */
describe('the Gmail OAuth client from the panel', () => {
  let settings: FakeSettings;
  let mailboxes: FakeMailboxes;
  let configure: ConfigureGmailClient;
  let get: GetGmailClient;

  beforeEach(() => {
    settings = new FakeSettings();
    mailboxes = new FakeMailboxes();
    configure = new ConfigureGmailClient(settings, mailboxes, new FakeClock(NOW));
    get = new GetGmailClient(settings, mailboxes);
  });

  it('says where the client comes from, by its id only, the redirect URI and how many mailboxes a new client would disconnect', async () => {
    settings.client = { source: 'INSTALLATION', clientId: 'old' };
    mailboxes.connected = 2;

    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ source: 'INSTALLATION', clientId: 'old', redirectUri: REDIRECT, editable: true, connectedMailboxes: 2 });
    settings.client = { source: 'ENVIRONMENT', clientId: 'env' };
    expect(expectOk(await get.execute({ actor: admin }))).toMatchObject({ source: 'ENVIRONMENT', editable: false });
    settings.client = undefined;
    expect(expectOk(await get.execute({ actor: admin }))).toMatchObject({ source: 'NONE', clientId: null, editable: true });
  });

  it('saves the first client, disconnecting nothing that is not connected', async () => {
    expect(expectOk(await configure.execute({ actor: admin, clientId: ' 123.apps.googleusercontent.com ', clientSecret: 'GOCSPX-secret' }))).toEqual({ disconnectedMailboxes: 0 });
    expect(settings.saved).toEqual([['123.apps.googleusercontent.com', 'GOCSPX-secret', NOW]]);
  });

  it('disconnects the connected mailboxes BEFORE it changes the client id (their grants belong to the old client), and says how many', async () => {
    settings.client = { source: 'INSTALLATION', clientId: 'old' };
    mailboxes.connected = 3;

    expect(expectOk(await configure.execute({ actor: admin, clientId: 'new', clientSecret: 's' }))).toEqual({ disconnectedMailboxes: 3 });
    expect(mailboxes.log).toEqual(['disconnect']);
  });

  it('keeps the mailboxes connected when only the secret changes', async () => {
    settings.client = { source: 'INSTALLATION', clientId: 'same' };
    mailboxes.connected = 3;

    expect(expectOk(await configure.execute({ actor: admin, clientId: 'same', clientSecret: 'rotated' }))).toEqual({ disconnectedMailboxes: 0 });
    expect(mailboxes.connected).toBe(3);
  });

  it('tries every mailbox, and keeps the old client when one could not be disconnected, saying how many changed (409, nothing half-saved)', async () => {
    settings.client = { source: 'INSTALLATION', clientId: 'old' };
    mailboxes.connected = 3;
    mailboxes.stuck = 1;

    const refused = expectErr(await configure.execute({ actor: admin, clientId: 'new', clientSecret: 's' }), GmailClientMailboxesNotDisconnectedError);

    expect([refused.disconnected, refused.failed]).toEqual([2, 1]);
    expect(settings.saved).toEqual([]);
    expect(settings.client).toEqual({ source: 'INSTALLATION', clientId: 'old' });

    mailboxes.stuck = 0; // the administrator saves again: the mailboxes already disconnected are not counted twice
    expect(expectOk(await configure.execute({ actor: admin, clientId: 'new', clientSecret: 's' }))).toEqual({ disconnectedMailboxes: 1 });
  });

  it.each<[string, () => void, { clientId?: string; clientSecret?: string }, new (...args: never[]) => unknown]>([
    ['the environment provides it (GMAIL_OAUTH_* win: 409)', () => (settings.client = { source: 'ENVIRONMENT', clientId: 'env' }), {}, GmailClientManagedByEnvironmentError],
    ['there is no redirect URI to authorize (no PUBLIC_URL: 409)', () => (settings.redirect = undefined), {}, GmailRedirectUriUnknownError],
    ['the client id is blank (422)', () => undefined, { clientId: '  ' }, InvalidGmailClientDataError],
    ['the client id has a space (422)', () => undefined, { clientId: 'a b' }, InvalidGmailClientDataError],
    ['the secret is blank (422)', () => undefined, { clientSecret: '' }, InvalidGmailClientDataError],
    ['the installation has no master key (409)', () => (settings.sealing = false), {}, SecretSealingNotConfiguredError],
  ])('refuses when %s, disconnecting nothing', async (_, arrange, overrides, error) => {
    arrange();
    mailboxes.connected = 1;
    const result = await configure.execute({ actor: admin, clientId: 'new', clientSecret: 's', ...overrides });

    expect(result.isErr() && result.unwrapErr() instanceof (error as never)).toBe(true);
    expect(mailboxes.log).toEqual([]);
  });

  it('is the organization administrator\'s only', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: agent, clientId: 'x', clientSecret: 'y' }), InsufficientRoleError);
  });
});
