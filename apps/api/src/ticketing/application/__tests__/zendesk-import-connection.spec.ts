import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportConnectionRepository } from '../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { ZENDESK_IMPORT_CONNECTED, ZENDESK_IMPORT_DISCONNECTED } from '../../domain/zendesk-import-connection.js';
import type { ZendeskConnectionTestOutcome } from '../../domain/zendesk-import-connection.js';
import { InvalidZendeskConnectionError, ZendeskConnectionRefusedError, ZendeskNotConnectedError, ZendeskUnavailableError, ZendeskUnexpectedResponseError } from '../../domain/zendesk-import.errors.js';
import type { ZendeskAccount, ZendeskAccountCatalog, ZendeskAccountFailure, ZendeskCredentials } from '../ports/zendesk-account.js';
import { ConnectZendesk, DisconnectZendesk, GetZendeskCatalog, GetZendeskConnection, TestZendeskConnection, zendeskImportTokenContext } from '../zendesk-import-connection.js';
import type { ConnectZendeskCommand, ZendeskImportConnectionDeps } from '../zendesk-import-connection.js';

const ADMIN_ID = '00000000-0000-7000-8000-0000000000e1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e2', tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000aa', role: 'PRODUCT_ADMIN' }], teamIds: [] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000aa', apiKeyId: '00000000-0000-7000-8000-0000000000ab', scopes: [] } as unknown as ActorRef;
const SECRET = 'zd-token-very-secret';
const CATALOG: ZendeskAccountCatalog = { brands: [{ id: '1', name: 'Acme', active: true }], groups: [{ id: '2', name: 'Tier 2' }], customStatuses: [{ id: '3', name: 'Waiting', active: true, category: 'hold' }] };

/** A Zendesk account that answers what the test says, and remembers the credentials it was given. */
class FakeZendeskAccount implements ZendeskAccount {
  outcome: ZendeskConnectionTestOutcome = 'OK';
  catalogAnswer: Result<ZendeskAccountCatalog, ZendeskAccountFailure> = Ok(CATALOG);
  readonly seen: ZendeskCredentials[] = [];

  test(credentials: ZendeskCredentials): Promise<ZendeskConnectionTestOutcome> {
    this.seen.push(credentials);
    return Promise.resolve(this.outcome);
  }

  catalog(credentials: ZendeskCredentials): Promise<Result<ZendeskAccountCatalog, ZendeskAccountFailure>> {
    this.seen.push(credentials);
    return Promise.resolve(this.catalogAnswer);
  }
}

/** ADR-0079 §1-3: the organization's administrator connects its Zendesk account, tests it, reads its catalog and disconnects it, in both modes. */
describe('the Zendesk connection of an organization', () => {
  let clock: FakeClock;
  let connections: InMemoryZendeskImportConnectionRepository;
  let account: FakeZendeskAccount;
  let sealer: FakeSecretSealer;
  let deps: ZendeskImportConnectionDeps;

  const command = (overrides: Partial<ConnectZendeskCommand> = {}): ConnectZendeskCommand => ({ actor: admin, subdomain: 'Acme', email: 'admin@acme.example.com', apiToken: SECRET, ...overrides });
  const connect = (overrides: Partial<ConnectZendeskCommand> = {}) => new ConnectZendesk(deps).execute(command(overrides));

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
    connections = new InMemoryZendeskImportConnectionRepository();
    account = new FakeZendeskAccount();
    sealer = new FakeSecretSealer();
    deps = { connections, account, sealer, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
  });

  describe('ConnectZendesk', () => {
    it('tests the credentials, keeps the token sealed for the organization and answers the connection without it', async () => {
      const view = expectOk(await connect({ requestsPerMinute: 400, correlationId: 'corr-1' }));

      expect(view).toEqual({ subdomain: 'acme', email: 'admin@acme.example.com', requestsPerMinute: 400, connectedAt: clock.now(), lastTest: { at: clock.now(), outcome: 'OK' } });
      expect(account.seen).toEqual([{ subdomain: 'acme', email: 'admin@acme.example.com', apiToken: SECRET, requestsPerMinute: 400 }]);
      expect(sealer.sealedContexts).toEqual([zendeskImportTokenContext(TEST_TENANT_ID)]);
      expect(zendeskImportTokenContext(TEST_TENANT_ID)).toBe(`zendesk-import:${TEST_TENANT_ID}`);
      expect(connections.stored()).toMatchObject({ token: `sealed(zendesk-import:${TEST_TENANT_ID})${SECRET}`, connectedBy: ADMIN_ID });
      expect(connections.outbox.map((event) => [event.type, event.correlationId])).toEqual([[ZENDESK_IMPORT_CONNECTED, 'corr-1']]);
      expect(JSON.stringify(view)).not.toContain(SECRET);
    });

    it('connects again over the same connection, replacing the credentials', async () => {
      expectOk(await connect());
      const { id } = connections.stored() ?? { id: '' };

      expectOk(await connect({ subdomain: 'globex', apiToken: 'other-token' }));

      expect(connections.stored()).toMatchObject({ id, subdomain: 'globex', token: `sealed(zendesk-import:${TEST_TENANT_ID})other-token` });
      expect(connections.outbox.map((event) => event.type)).toEqual([ZENDESK_IMPORT_CONNECTED, ZENDESK_IMPORT_CONNECTED]);
    });

    it.each([
      ['a product administrator', productAdmin],
      ['a service', service],
    ])('refuses %s before asking Zendesk anything', async (_, actor) => {
      expectErr(await connect({ actor }), InsufficientRoleError);
      expect(account.seen).toEqual([]);
      expect(connections.outbox).toEqual([]);
    });

    it('refuses a subdomain that is not a DNS label before asking Zendesk', async () => {
      const error = expectErr(await connect({ subdomain: 'acme.zendesk.com' }), InvalidZendeskConnectionError);
      expect(error.problemField).toEqual({ field: 'subdomain' });
      expect(account.seen).toEqual([]);
    });

    it('refuses without a master key, as mailboxes do, before sending the token anywhere', async () => {
      deps = { ...deps, sealer: new FakeSecretSealer(false) };

      expectErr(await connect(), SecretSealingNotConfiguredError);
      expect(account.seen).toEqual([]);
      expect(connections.stored()).toBeUndefined();
    });

    it.each(['UNAUTHORIZED', 'NOT_FOUND', 'NOT_ADMIN'] as const)('refuses credentials Zendesk answers %s for, and keeps nothing', async (outcome) => {
      account.outcome = outcome;

      const error = expectErr(await connect(), ZendeskConnectionRefusedError);
      expect(error.problemField).toEqual({ field: outcome === 'NOT_FOUND' ? 'subdomain' : 'apiToken', reason: outcome });
      expect(error.message).not.toContain(SECRET);
      expect(sealer.sealedContexts).toEqual([]);
      expect(connections.stored()).toBeUndefined();
    });

    // P3 review: an answer Zendesk was not expected to give (schema drift, a malformed or oversized body, users/me without a user) is no refusal of the token.
    it('answers an unexpected answer of Zendesk as its own problem, naming no field, and keeps nothing', async () => {
      account.outcome = 'UNEXPECTED_RESPONSE';

      const error = expectErr(await connect(), ZendeskUnexpectedResponseError);
      expect(error.problemField).toBeUndefined();
      expect(sealer.sealedContexts).toEqual([]);
      expect(connections.stored()).toBeUndefined();
    });

    it('answers unavailable when Zendesk cannot be reached, and keeps the previous connection as it was', async () => {
      expectOk(await connect());
      account.outcome = 'UNAVAILABLE';

      expectErr(await connect({ subdomain: 'globex' }), ZendeskUnavailableError);
      expect(connections.stored()?.subdomain).toBe('acme');
      expect(connections.outbox).toHaveLength(1);
    });
  });

  describe('GetZendeskConnection', () => {
    it('answers null while never connected, and the connection without its token once connected', async () => {
      expect(expectOk(await new GetZendeskConnection(connections).execute({ actor: admin }))).toBeNull();
      expectOk(await connect());

      expect(expectOk(await new GetZendeskConnection(connections).execute({ actor: admin }))).toEqual({
        subdomain: 'acme',
        email: 'admin@acme.example.com',
        requestsPerMinute: 200,
        connectedAt: clock.now(),
        lastTest: { at: clock.now(), outcome: 'OK' },
      });
    });

    it('is the administrator\'s only', async () => {
      expectErr(await new GetZendeskConnection(connections).execute({ actor: productAdmin }), InsufficientRoleError);
    });
  });

  describe('TestZendeskConnection', () => {
    it('tests the stored credentials, unsealed with the organization\'s context, and keeps how it went', async () => {
      expectOk(await connect());
      account.seen.length = 0;
      account.outcome = 'UNAUTHORIZED';
      clock.advance({ minutes: 5 });

      const view = expectOk(await new TestZendeskConnection(deps).execute({ actor: admin }));

      expect(account.seen).toEqual([{ subdomain: 'acme', email: 'admin@acme.example.com', apiToken: SECRET, requestsPerMinute: 200 }]);
      expect(view.lastTest).toEqual({ at: clock.now(), outcome: 'UNAUTHORIZED' });
      expect(connections.stored()?.lastTest).toEqual({ at: clock.now(), outcome: 'UNAUTHORIZED' });
      expect(connections.outbox).toHaveLength(1);
    });

    // P3 review: a sealed token that no longer opens (an unknown or rotated-out key) is a fault of the installation: it surfaces, never as a test outcome.
    it('lets a token that does not open surface as a fault, keeping no outcome of a test that never ran', async () => {
      expectOk(await connect());
      account.seen.length = 0;
      deps = { ...deps, sealer: { available: true, seal: (plain, context) => sealer.seal(plain, context), unseal: () => Promise.reject(new Error('unknown key k0')) } };

      await expect(new TestZendeskConnection(deps).execute({ actor: admin })).rejects.toThrow('unknown key k0');
      expect(account.seen).toEqual([]);
      expect(connections.stored()?.lastTest?.outcome).toBe('OK');
    });

    it('refuses without a connection, and anybody but the administrator', async () => {
      expectErr(await new TestZendeskConnection(deps).execute({ actor: admin }), ZendeskNotConnectedError);
      expectOk(await connect());
      expectErr(await new TestZendeskConnection(deps).execute({ actor: productAdmin }), InsufficientRoleError);
    });
  });

  describe('DisconnectZendesk', () => {
    it('forgets the sealed token, records it once, and is idempotent', async () => {
      expectOk(await connect());

      expectOk(await new DisconnectZendesk(deps).execute({ actor: admin, correlationId: 'corr-2' }));
      expectOk(await new DisconnectZendesk(deps).execute({ actor: admin }));

      expect(connections.stored()).toMatchObject({ token: null, subdomain: null, email: null });
      expect(connections.outbox.map((event) => event.type)).toEqual([ZENDESK_IMPORT_CONNECTED, ZENDESK_IMPORT_DISCONNECTED]);
      expect(expectOk(await new GetZendeskConnection(connections).execute({ actor: admin }))).toBeNull();
    });

    it('does nothing for an organization that never connected', async () => {
      expectOk(await new DisconnectZendesk(deps).execute({ actor: admin }));
      expect(connections.outbox).toEqual([]);
    });

    it('is the administrator\'s only', async () => {
      expectOk(await connect());
      expectErr(await new DisconnectZendesk(deps).execute({ actor: productAdmin }), InsufficientRoleError);
      expect(connections.stored()?.token).not.toBeNull();
    });
  });

  describe('GetZendeskCatalog', () => {
    it('reads the brands, groups and custom statuses with the stored credentials', async () => {
      expectOk(await connect());
      account.seen.length = 0;

      expect(expectOk(await new GetZendeskCatalog(deps).execute({ actor: admin }))).toEqual(CATALOG);
      expect(account.seen).toEqual([{ subdomain: 'acme', email: 'admin@acme.example.com', apiToken: SECRET, requestsPerMinute: 200 }]);
    });

    it('refuses without a connection and anybody but the administrator', async () => {
      expectErr(await new GetZendeskCatalog(deps).execute({ actor: admin }), ZendeskNotConnectedError);
      expectOk(await connect());
      expectErr(await new GetZendeskCatalog(deps).execute({ actor: productAdmin }), InsufficientRoleError);
    });

    it('answers Zendesk unreachable as unavailable', async () => {
      expectOk(await connect());
      account.catalogAnswer = Err('UNAVAILABLE');

      expectErr(await new GetZendeskCatalog(deps).execute({ actor: admin }), ZendeskUnavailableError);
    });

    it.each(['UNAUTHORIZED', 'NOT_FOUND'] as const)('answers a %s failure of Zendesk as refused credentials with that reason', async (failure) => {
      expectOk(await connect());
      account.catalogAnswer = Err(failure);

      expect(expectErr(await new GetZendeskCatalog(deps).execute({ actor: admin }), ZendeskConnectionRefusedError).reason).toBe(failure);
    });

    it('answers an unexpected answer of Zendesk as its own problem, not as refused credentials', async () => {
      expectOk(await connect());
      account.catalogAnswer = Err('UNEXPECTED_RESPONSE');

      expectErr(await new GetZendeskCatalog(deps).execute({ actor: admin }), ZendeskUnexpectedResponseError);
    });
  });
});
