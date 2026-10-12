import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { actors, FakeConnectionSecrets, FakeMailboxAuthorizer, InMemoryConnectionAttempts, PRODUCT, stubMailbox } from '../../../../test/support/email-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { MailboxConnectionFailedError, MailboxConnectionNotConfiguredError, MailboxNotFoundError, MailboxProviderUnavailableError } from '../../domain/email.errors.js';
import { SupportMailbox } from '../../domain/support-mailbox.js';
import { mailboxTokenContext } from '../mailbox-token.js';
import type { Mailbox, MailboxAccess } from '../ports/mailbox.js';
import type { MailboxConnected, MailboxConnectionDeps } from '../mailbox-connection.js';
import { CONNECTION_ATTEMPT_TTL_SECONDS, CompleteMailboxConnection, DisconnectMailbox, StartMailboxConnection } from '../mailbox-connection.js';

describe('connecting a mailbox by its own consent (ADR-0048 §2)', () => {
  let clock: FakeClock;
  let mailboxes: InMemorySupportMailboxRepository;
  let attempts: InMemoryConnectionAttempts;
  let authorizer: FakeMailboxAuthorizer;
  let sealer: FakeSecretSealer;
  let secrets: FakeConnectionSecrets;
  let profileAddress: string;
  let mailbox: Mailbox & { readonly calls: Array<{ method: string; access: MailboxAccess }> };
  let connected: MailboxConnected[];
  let mailboxId: string;
  let start: StartMailboxConnection;
  let complete: CompleteMailboxConnection;
  let disconnect: DisconnectMailbox;
  let deps: MailboxConnectionDeps;
  let logger: FakeAppLogger;

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    mailboxes = new InMemorySupportMailboxRepository();
    attempts = new InMemoryConnectionAttempts();
    authorizer = new FakeMailboxAuthorizer();
    sealer = new FakeSecretSealer();
    secrets = new FakeConnectionSecrets();
    profileAddress = 'Soporte@Acme.example.com';
    connected = [];
    mailbox = stubMailbox({ start: () => Promise.resolve(Ok({ address: profileAddress, cursor: '4242' })) });
    const registered = SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT }, contexts.create({ actor: actors.tenantAdmin })).unwrap();
    expectOk(await mailboxes.save(registered));
    mailboxId = registered.id;
    logger = new FakeAppLogger();
    deps = { mailboxes, attempts, authorizer, sealer, secrets, mailbox, clock, contexts, unitOfWork: new InMemoryUnitOfWork(), logger, onConnected: (event: MailboxConnected) => { connected.push(event); return Promise.resolve(); } };
    start = new StartMailboxConnection(deps);
    complete = new CompleteMailboxConnection(deps);
    disconnect = new DisconnectMailbox(deps);
  });

  const consent = async (): Promise<string> => {
    const started = expectOk(await start.execute({ actor: actors.productAdmin, mailboxId }));
    return new URL(started.authorizationUrl).searchParams.get('state') ?? '';
  };

  it('starts with a fresh state and a PKCE challenge, the mailbox suggested, kept ten minutes with its verifier sealed', async () => {
    const started = expectOk(await start.execute({ actor: actors.productAdmin, mailboxId }));
    const url = new URL(started.authorizationUrl);
    expect(url.searchParams.get('login_hint')).toBe('soporte@acme.example.com');
    expect(url.searchParams.get('code_challenge')).toBe(secrets.challengeOf('random-2'));
    expect(started.expiresAt).toEqual(new Date(clock.now().getTime() + CONNECTION_ATTEMPT_TTL_SECONDS * 1000));
    const [attempt] = [...attempts.attempts.values()];
    expect(attempt).toMatchObject({ stateHash: secrets.digestOf('random-1'), mailboxId, agentId: actors.productAdmin.agentId });
    expect(attempt?.codeVerifier).not.toBe('random-2');
  });

  it('refuses to start without an OAuth client or a master key, and for whoever does not manage the mailbox', async () => {
    expectErr(await start.execute({ actor: actors.otherAdmin, mailboxId }), MailboxNotFoundError);
    authorizer.configured = false;
    expectErr(await start.execute({ actor: actors.tenantAdmin, mailboxId }), MailboxConnectionNotConfiguredError);
    authorizer.configured = true;
    const unsealed = new StartMailboxConnection({ ...deps, sealer: new FakeSecretSealer(false) });
    expectErr(await unsealed.execute({ actor: actors.tenantAdmin, mailboxId }), SecretSealingNotConfiguredError);
  });

  it('completes: redeems the code with the verifier, checks the account is the mailbox, seals the refresh token and connects', async () => {
    const state = await consent();
    const result = expectOk(await complete.execute({ actor: actors.productAdmin, state, code: 'code-1' }));
    expect(result).toEqual({ mailboxId });
    expect(authorizer.exchanges).toEqual([{ code: 'code-1', codeVerifier: 'random-2' }]);
    const stored = (await mailboxes.findById(mailboxId)).unwrap();
    expect(stored.status).toBe('CONNECTED');
    expect(await sealer.unseal(stored.refreshToken as SealedSecret, mailboxTokenContext(TEST_TENANT_ID, mailboxId))).toBe('1//refresh-token');
    expect(connected).toEqual([{ tenantId: TEST_TENANT_ID, mailboxId, cursor: '4242' }]);
    expect(mailboxes.outbox.map((event) => event.type)).toContain('email.mailbox-connected');
    // used once
    expect(expectErr(await complete.execute({ actor: actors.productAdmin, state, code: 'code-1' }), MailboxConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
  });

  it('refuses an attempt that expired, or that another agent started', async () => {
    let state = await consent();
    clock.advance({ seconds: CONNECTION_ATTEMPT_TTL_SECONDS });
    expect(expectErr(await complete.execute({ actor: actors.productAdmin, state, code: 'c' }), MailboxConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
    state = await consent();
    expect(expectErr(await complete.execute({ actor: actors.tenantAdmin, state, code: 'c' }), MailboxConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
    expect(authorizer.exchanges).toEqual([]);
  });

  it('refuses another account than the mailbox, and revokes what it was given', async () => {
    profileAddress = 'someone.else@acme.example.com';
    const state = await consent();
    expect(expectErr(await complete.execute({ actor: actors.productAdmin, state, code: 'c' }), MailboxConnectionFailedError).reason).toBe('ADDRESS_MISMATCH');
    expect(authorizer.revoked).toEqual(['1//refresh-token']);
    expect((await mailboxes.findById(mailboxId)).unwrap().status).toBe('NOT_CONNECTED');
    expect(connected).toEqual([]);
  });

  it.each<[string, FakeMailboxAuthorizer['next'], string]>([
    ['a code the provider refuses', { kind: 'REJECTED' }, 'CODE_REJECTED'],
    ['a consent without the Gmail scope', { kind: 'OK', refreshToken: '1//x', scope: 'openid email' }, 'SCOPE_MISSING'],
    ['a consent without a refresh token', { kind: 'OK', refreshToken: null, scope: 'https://www.googleapis.com/auth/gmail.modify' }, 'NO_REFRESH_TOKEN'],
  ])('refuses %s', async (_, next, reason) => {
    authorizer.next = next;
    const state = await consent();
    expect(expectErr(await complete.execute({ actor: actors.productAdmin, state, code: 'c' }), MailboxConnectionFailedError).reason).toBe(reason);
    expect((await mailboxes.findById(mailboxId)).unwrap().status).toBe('NOT_CONNECTED');
  });

  it('answers that the provider is unavailable when it cannot redeem the code or read the profile', async () => {
    authorizer.next = { kind: 'UNAVAILABLE' };
    expectErr(await complete.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }), MailboxProviderUnavailableError);
    authorizer.next = { kind: 'OK', refreshToken: '1//x', scope: 'https://www.googleapis.com/auth/gmail.modify' };
    mailbox = stubMailbox({ start: () => Promise.resolve(Err({ kind: 'UNAVAILABLE' })) });
    const failing = new CompleteMailboxConnection({ ...deps, mailbox });
    expectErr(await failing.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }), MailboxProviderUnavailableError);
  });

  it('disconnects on request: the grant is revoked at the provider and the token dropped', async () => {
    expectOk(await complete.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }));
    expectOk(await disconnect.execute({ actor: actors.tenantAdmin, mailboxId }));
    expect(authorizer.revoked).toEqual(['1//refresh-token']);
    expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ status: 'DISCONNECTED', refreshToken: null, disconnectReason: 'BY_ADMIN' });
    expectOk(await disconnect.execute({ actor: actors.tenantAdmin, mailboxId })); // idempotent
    expectErr(await disconnect.execute({ actor: actors.otherAdmin, mailboxId }), MailboxNotFoundError);
  });

  describe('review round 1', () => {
    const OK_GRANT = { kind: 'OK', refreshToken: '1//refresh-token', scope: 'https://www.googleapis.com/auth/gmail.modify' } as const;

    it.each<[string, Partial<MailboxConnectionDeps>, unknown]>([
      ['the master key is gone when the token is sealed', { sealer: new FakeSecretSealer(false) }, SecretSealingNotConfiguredError],
      ['Google cannot be reached for the profile', { mailbox: stubMailbox({ start: () => Promise.resolve(Err({ kind: 'UNAVAILABLE' })) }) }, MailboxProviderUnavailableError],
      ['Gmail refuses the fresh grant (the Gmail API is not enabled)', { mailbox: stubMailbox({ start: () => Promise.resolve(Err({ kind: 'REVOKED' })) }) }, MailboxConnectionFailedError],
    ])('revokes the grant Google gave when %s, and logs why', async (_, overrides, error) => {
      const state = await consent();
      authorizer.next = OK_GRANT;
      const failing = new CompleteMailboxConnection({ ...deps, ...overrides });
      expectErr(await failing.execute({ actor: actors.productAdmin, state, code: 'c' }), error as never);
      expect(authorizer.revoked).toEqual(['1//refresh-token']);
      expect((await mailboxes.findById(mailboxId)).unwrap().status).toBe('NOT_CONNECTED');
      expect(logger.warnings.map((line) => line.event)).toEqual(['mailbox_connection_failed']);
      expect(JSON.stringify(logger.warnings)).not.toContain('refresh');
    });

    it('names a grant Gmail refuses at once MAILBOX_ACCESS_REFUSED, apart from a refused code', async () => {
      const failing = new CompleteMailboxConnection({ ...deps, mailbox: stubMailbox({ start: () => Promise.resolve(Err({ kind: 'REVOKED' })) }) });
      expect(expectErr(await failing.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }), MailboxConnectionFailedError).reason).toBe('MAILBOX_ACCESS_REFUSED');
    });

    it('revokes the grant when the mailbox cannot be saved, or the poller cannot be started', async () => {
      const state = await consent();
      const conflicting = Object.assign(Object.create(mailboxes) as InMemorySupportMailboxRepository, { save: () => Promise.resolve(Err(new ConcurrencyError('SupportMailbox', mailboxId))) });
      expectErr(await new CompleteMailboxConnection({ ...deps, mailboxes: conflicting }).execute({ actor: actors.productAdmin, state, code: 'c' }), ConcurrencyError);
      expect(authorizer.revoked).toEqual(['1//refresh-token']);
      const throwing = new CompleteMailboxConnection({ ...deps, onConnected: () => Promise.reject(new Error('the scheduler is down')) });
      await expect(throwing.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' })).rejects.toThrow('the scheduler is down');
      expect(authorizer.revoked).toEqual(['1//refresh-token', '1//refresh-token']);
    });

    it('starts the poller in the same unit of work as the connection, so one never commits without the other', async () => {
      let inside = false;
      const unitOfWork = { afterCommit: () => undefined, run: async <T, E>(work: () => Promise<Result<T, E>>) => { inside = true; try { return await work(); } finally { inside = false; } } };
      const seen: boolean[] = [];
      const durable = new CompleteMailboxConnection({ ...deps, unitOfWork, onConnected: () => { seen.push(inside); return Promise.resolve(); } });
      expectOk(await durable.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }));
      expect(seen).toEqual([true]);
    });

    it('does not let another agent burn an attempt: the one who started it still completes it', async () => {
      const state = await consent();
      expect(expectErr(await complete.execute({ actor: actors.tenantAdmin, state, code: 'c' }), MailboxConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
      expectOk(await complete.execute({ actor: actors.productAdmin, state, code: 'c' }));
    });

    it('disconnects even when the grant cannot be revoked or its token opened, and logs it', async () => {
      expectOk(await complete.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }));
      authorizer.revoke = () => Promise.reject(new Error('google is down'));
      expectOk(await disconnect.execute({ actor: actors.tenantAdmin, mailboxId }));
      expect((await mailboxes.findById(mailboxId)).unwrap().status).toBe('DISCONNECTED');
      expect(logger.warnings).toEqual([{ event: 'mailbox_grant_not_revoked', fields: { mailboxId } }]);

      expectOk(await complete.execute({ actor: actors.productAdmin, state: await consent(), code: 'c' }));
      const broken = new DisconnectMailbox({ ...deps, sealer: { available: true, seal: sealer.seal.bind(sealer), unseal: () => Promise.reject(new Error('key gone')) } });
      expectOk(await broken.execute({ actor: actors.tenantAdmin, mailboxId }));
      expect((await mailboxes.findById(mailboxId)).unwrap().status).toBe('DISCONNECTED');
      expect(logger.warnings.map((line) => line.event)).toEqual(['mailbox_grant_not_revoked', 'mailbox_grant_not_revoked']);
    });
  });
});
