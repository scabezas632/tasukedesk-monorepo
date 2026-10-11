import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { IdentityProviderDiscoveryFailedError } from '../../domain/identity-provider.errors.js';
import { NO_JIT } from '../../domain/oidc-settings.js';
import type { ClientAuthMethod, ProviderEndpoints, UrlRule } from '../../domain/oidc-settings.js';
import { DISCOVERY_MAX_AGE_MS, DISCOVERY_MIN_INTERVAL_MS, ProviderDiscoveryRefresher } from '../provider-discovery-refresher.js';

const ISSUER = 'https://login.acme.example.com';
const ORIGINAL = { authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` };
const HOUR_MS = 3_600_000;

class RecordingLogger implements AppLogger {
  readonly lines: Array<[string, LogFields | undefined]> = [];
  readonly errors: Array<[string, LogFields | undefined]> = [];
  info(): void {}
  warn(event: string, fields?: LogFields): void {
    this.lines.push([event, fields]);
  }
  error(event: string, fields?: LogFields): void {
    this.errors.push([event, fields]);
  }
}

/** A discovery that answers when the test says so: what lets two refreshes overlap. */
class GatedDiscovery extends FakeProviderDiscovery {
  private release: (() => void) | undefined;
  private readonly gate = new Promise<void>((resolve) => {
    this.release = resolve;
  });
  open(): void {
    this.release?.();
  }
  override async discover(issuer: string, method: ClientAuthMethod, rule?: UrlRule): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>> {
    await this.gate;
    return super.discover(issuer, method, rule);
  }
}

/**
 * F41: an OIDC provider's discovery metadata is read again when it is older than a day (checked when a sign-in starts) or after its token endpoint or key set failed, always
 * through the guarded discovery, bounded: one refresh at a time per provider (single flight) and none again before a minimum interval, whatever happened (no storm). What
 * moved is persisted (and audited as an update by the system); a failure leaves the stored endpoints and is logged without anything personal.
 */
describe('ProviderDiscoveryRefresher (F41)', () => {
  let clock: FakeClock;
  let providers: InMemoryAgentIdentityProviderRepository;
  let discovery: FakeProviderDiscovery;
  let logger: RecordingLogger;
  let refresher: ProviderDiscoveryRefresher;
  let contexts: DefaultDomainContextFactory;

  const build = (): void => {
    refresher = new ProviderDiscoveryRefresher(providers, discovery, new InMemoryUnitOfWork(), contexts, clock, logger);
  };
  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    providers = new InMemoryAgentIdentityProviderRepository();
    discovery = new FakeProviderDiscovery();
    logger = new RecordingLogger();
    build();
  });

  const aProvider = async (): Promise<AgentIdentityProvider> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT, endpoints: ORIGINAL,
    }, ctx));
    expectOk(await providers.save(provider));
    providers.outbox.length = 0; // the creation: what the refresh records is what follows
    return (await providers.findById(provider.id)).unwrap();
  };
  const stored = async (provider: AgentIdentityProvider): Promise<AgentIdentityProvider> => (await providers.findById(provider.id)).unwrap();

  it('leaves a provider discovered less than a day ago alone', async () => {
    const provider = await aProvider();
    clock.advance({ seconds: DISCOVERY_MAX_AGE_MS / 1000 - 1 });
    expect(await refresher.refreshIfStale(provider, TEST_TENANT_ID)).toBe(provider);
    expect(discovery.asked).toEqual([]);
  });

  it('reads a stale provider\'s document again through the guarded discovery, persists the time and answers the refreshed provider', async () => {
    const provider = await aProvider();
    clock.advance({ seconds: DISCOVERY_MAX_AGE_MS / 1000 + 1 });
    const refreshed = await refresher.refreshIfStale(provider, TEST_TENANT_ID);
    expect(discovery.asked).toEqual([{ issuer: ISSUER, method: 'client_secret_basic' }]);
    expect(refreshed.oidc()?.discoveredAt).toEqual(clock.now());
    expect((await stored(provider)).oidc()?.discoveredAt).toEqual(clock.now());
    expect(providers.outbox).toEqual([]); // nothing moved: nothing audited
  });

  it('takes endpoints that moved, audited as an update by the system naming them, and logs it without a URL', async () => {
    const provider = await aProvider();
    clock.advance({ seconds: DISCOVERY_MAX_AGE_MS / 1000 + 1 });
    const moved = { ...ORIGINAL, tokenEndpoint: `${ISSUER}/v2/token` };
    discovery = new (class extends FakeProviderDiscovery {
      override async discover(issuer: string, method: ClientAuthMethod, rule?: UrlRule): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>> {
        await super.discover(issuer, method, rule);
        return Ok(moved);
      }
    })();
    build();
    expect((await refresher.refreshIfStale(provider, TEST_TENANT_ID)).oidc()?.tokenEndpoint).toBe(`${ISSUER}/v2/token`);
    expect(providers.outbox.map((event) => [event.type, event.actor.type, event.payload['fields']])).toEqual([['identity.identity-provider-updated', 'SYSTEM', ['tokenEndpoint']]]);
    expect(logger.lines).toEqual([['provider_discovery_changed', { provider: 'acme-entra', fields: 'tokenEndpoint' }]]);
  });

  it('keeps the stored endpoints when the document cannot be read, logs the reason only, and does not try again before the interval', async () => {
    const provider = await aProvider();
    clock.advance({ seconds: DISCOVERY_MAX_AGE_MS / 1000 + 1 });
    discovery.failFor(ISSUER, 'UNREACHABLE');
    expect(await refresher.refreshIfStale(provider, TEST_TENANT_ID)).toBe(provider);
    expect(await refresher.refreshIfStale(provider, TEST_TENANT_ID)).toBe(provider);
    expect(discovery.asked).toHaveLength(1);
    expect(logger.lines).toEqual([['provider_discovery_refresh_failed', { provider: 'acme-entra', reason: 'UNREACHABLE' }]]);
    clock.advance({ seconds: DISCOVERY_MIN_INTERVAL_MS / 1000 });
    await refresher.refreshIfStale(provider, TEST_TENANT_ID);
    expect(discovery.asked).toHaveLength(2);
  });

  it('refreshes after a failure of the provider\'s endpoints however fresh, at most once per interval', async () => {
    const provider = await aProvider();
    await refresher.refreshAfterFailure(provider, TEST_TENANT_ID);
    await refresher.refreshAfterFailure(provider, TEST_TENANT_ID);
    expect(discovery.asked).toHaveLength(1);
    clock.advance({ seconds: DISCOVERY_MIN_INTERVAL_MS / 1000 });
    await refresher.refreshAfterFailure(provider, TEST_TENANT_ID);
    expect(discovery.asked).toHaveLength(2);
  });

  it('runs one refresh per provider at a time: concurrent sign-ins share it (single flight)', async () => {
    const provider = await aProvider();
    clock.advance({ seconds: 25 * HOUR_MS / 1000 });
    const gated = new GatedDiscovery();
    discovery = gated;
    build();
    const all = Promise.all([refresher.refreshIfStale(provider, TEST_TENANT_ID), refresher.refreshIfStale(provider, TEST_TENANT_ID), refresher.refreshAfterFailure(provider, TEST_TENANT_ID)]);
    gated.open();
    const [first, second] = await all;
    expect(gated.asked).toHaveLength(1);
    expect(first?.oidc()?.discoveredAt).toEqual(clock.now());
    expect(second?.oidc()?.discoveredAt).toEqual(clock.now());
  });

  it('treats a provider stored before the time was kept as stale', async () => {
    const provider = await aProvider();
    const settings = provider.oidc();
    if (settings === undefined) throw new Error('an OIDC provider');
    const legacy = AgentIdentityProvider.fromSnapshot({ ...provider.toSnapshot(), settings: { ...settings, discoveredAt: null } });
    await refresher.refreshIfStale(legacy, TEST_TENANT_ID);
    expect(discovery.asked).toHaveLength(1);
  });

  // F57: "never fails the caller" holds for what throws too (the discovery, the unit of work, a read of a corrupt document, a write): the sign-in goes on with what it
  // has, the failure is logged by a closed code (never the error's text, which may name a URL or a person), and the single flight is released.
  describe('when something throws', () => {
    const CORRUPT = 'a stored document that cannot be read (a corrupt document) at user ada@acme.example.com';
    it.each<[string, () => void]>([
      ['the discovery', () => {
        discovery = new (class extends FakeProviderDiscovery {
          override async discover(issuer: string, method: ClientAuthMethod, rule?: UrlRule): Promise<Result<ProviderEndpoints, IdentityProviderDiscoveryFailedError>> {
            await super.discover(issuer, method, rule);
            throw new TypeError(`fetch failed for ${issuer}`);
          }
        })();
      }],
      ['the read of the provider', () => {
        providers.findById = () => Promise.reject(new Error(CORRUPT));
      }],
      ['the write of the provider', () => {
        providers.save = () => Promise.reject(new Error('connection lost'));
      }],
    ])('keeps what is stored and answers the provider when %s throws, logging a code only, and frees the single flight', async (_, breakIt) => {
      const provider = await aProvider();
      clock.advance({ seconds: DISCOVERY_MAX_AGE_MS / 1000 + 1 });
      breakIt();
      build();
      const answers = await Promise.all([refresher.refreshIfStale(provider, TEST_TENANT_ID), refresher.refreshIfStale(provider, TEST_TENANT_ID)]);
      expect(answers).toEqual([provider, provider]);
      await expect(refresher.refreshAfterFailure(provider, TEST_TENANT_ID)).resolves.toBeUndefined();
      expect(logger.errors).toEqual([['provider_discovery_refresh_failed', { provider: 'acme-entra', reason: 'UNEXPECTED_ERROR' }]]);
      expect(JSON.stringify(logger.errors)).not.toMatch(/ada@|login\.acme|connection lost/);
      clock.advance({ seconds: DISCOVERY_MIN_INTERVAL_MS / 1000 });
      expect(await refresher.refreshIfStale(provider, TEST_TENANT_ID)).toBe(provider); // a new attempt runs: nothing is left in flight
      expect(logger.errors).toHaveLength(2);
    });
  });

  it('never refreshes a bridge', async () => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const bridge = expectOk(AgentIdentityProvider.create({ slug: 'acme', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }, ctx));
    await refresher.refreshAfterFailure(bridge, TEST_TENANT_ID);
    expect(await refresher.refreshIfStale(bridge, TEST_TENANT_ID)).toBe(bridge);
    expect(discovery.asked).toEqual([]);
  });
});
