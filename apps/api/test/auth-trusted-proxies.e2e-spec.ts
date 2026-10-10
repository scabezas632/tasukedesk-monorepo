import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../src/identity/application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../src/identity/domain/identity.errors.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import type { Result } from '../src/shared/kernel/result.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const ADDRESS_LIMIT = 2;
const WINDOW_SECONDS = 60;
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** `agent:<name>` is a token of that subject; anything else does not verify. */
class NamedVerifier implements ExternalTokenVerifier {
  verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError>> {
    return Promise.resolve(token.startsWith('agent:') ? Ok({ provider: 'google', subject: token.slice('agent:'.length) }) : Err(new AuthenticationFailedError('BAD_SIGNATURE')));
  }
}

/** supertest connects from the loopback address, so the socket is always `127.0.0.1` (or its IPv6 form): the hop that may or may not be trusted. */
async function appTrusting(trustedProxies: readonly string[] | undefined) {
  // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
  const clock = new FakeClock(new Date('2036-06-01T12:00:00.000Z'));
  const testApp = await createTestApp({
    clock,
    ids: new FakeIdGenerator(),
    agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
    externalTokenVerifier: new NamedVerifier(),
    exchangeAddressRateLimiter: new InMemoryRateLimiter(clock, { limit: ADDRESS_LIMIT, windowSeconds: WINDOW_SECONDS, maxKeys: 100 }),
    ...(trustedProxies === undefined ? {} : { trustedProxies }),
  });
  const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'ada' }));
  expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: 'ada' }));
  return { testApp, clock, http: request(testApp.app.getHttpServer()) };
}

/**
 * The address brake of the token exchange keys on the address of the END USER when the hop in front of the API is trusted (`TRUSTED_PROXIES`, docs/07): the panel BFF forwards the
 * address of the agent in `X-Forwarded-For`. Addresses below are documentation ranges (RFC 5737); the budget of the address is {@link ADDRESS_LIMIT} unverifiable tokens a window.
 */
describe('address brake of the token exchange behind a proxy: POST /v1/auth/exchange', () => {
  describe('with the loopback hop trusted', () => {
    let testApp: TestApp;
    let clock: FakeClock;
    let http: ReturnType<typeof request>;
    beforeAll(async () => {
      ({ testApp, clock, http } = await appTrusting(['loopback']));
    });
    afterAll(async () => {
      await testApp.close();
    });
    beforeEach(() => {
      clock.advance({ seconds: WINDOW_SECONDS + 1 }); // every test starts in a window of its own
    });

    const exchangeFrom = (forwardedFor: string, subjectToken = 'garbage') => http.post('/v1/auth/exchange').set('X-Forwarded-For', forwardedFor).send({ subjectToken });

    it('gives each forwarded end user a budget of its own: one exhausts theirs and the other still passes', async () => {
      for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchangeFrom('203.0.113.10').expect(401);
      await exchangeFrom('203.0.113.10').expect(429);
      await exchangeFrom('203.0.113.11').expect(401);
    });

    it('gives the unit of a login back to the forwarded address, not to the hop', async () => {
      await exchangeFrom('203.0.113.10').expect(401); // one unit of the limit spent
      for (let i = 0; i < ADDRESS_LIMIT * 3; i += 1) await exchangeFrom('203.0.113.10', 'agent:ada').expect(200); // each login is refunded to the same address
      await exchangeFrom('203.0.113.10').expect(401); // its last unit
      await exchangeFrom('203.0.113.10').expect(429);
      for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchangeFrom('203.0.113.11').expect(401); // the logins above did not touch another address
      await exchangeFrom('203.0.113.11').expect(429);
    });

    // Express reads X-Forwarded-For from the right: it drops the trusted hops and the first untrusted address is the client. What is written left of it is whatever the client
    // chose to send, so it counts for nothing and varying it does not buy a new budget.
    it('resolves a spoofed left-most entry to the right-most untrusted address: forging the left side buys no budget', async () => {
      await exchangeFrom('198.51.100.1, 203.0.113.9').expect(401);
      await exchangeFrom('198.51.100.2, 203.0.113.9').expect(401);
      await exchangeFrom('198.51.100.3, 203.0.113.9').expect(429); // same client, a third "different" address on the left
      await exchangeFrom('198.51.100.1, 203.0.113.12').expect(401); // another real client behind the same forged entry
    });

    it('counts an IPv6 end user by its /64, as the socket address is counted', async () => {
      for (let i = 0; i < ADDRESS_LIMIT; i += 1) await exchangeFrom(`2001:db8:0:1::${i + 1}`).expect(401);
      await exchangeFrom('2001:db8:0:1::ff').expect(429);
      await exchangeFrom('2001:db8:0:2::1').expect(401);
    });
  });

  describe.each([
    ['nothing trusted', undefined],
    ['a range that does not hold the hop', ['10.0.0.0/8']],
  ])('with %s', (_label, trustedProxies) => {
    let testApp: TestApp;
    let clock: FakeClock;
    let http: ReturnType<typeof request>;
    beforeAll(async () => {
      ({ testApp, clock, http } = await appTrusting(trustedProxies));
    });
    afterAll(async () => {
      await testApp.close();
    });
    beforeEach(() => {
      clock.advance({ seconds: WINDOW_SECONDS + 1 });
    });

    it('ignores X-Forwarded-For: every forwarded address shares the budget of the hop that connects', async () => {
      const exchangeFrom = (forwardedFor: string) => http.post('/v1/auth/exchange').set('X-Forwarded-For', forwardedFor).send({ subjectToken: 'garbage' });
      await exchangeFrom('203.0.113.10').expect(401);
      await exchangeFrom('203.0.113.11').expect(401);
      await exchangeFrom('203.0.113.12').expect(429);
      await exchangeFrom('203.0.113.10').expect(429);
    });
  });
});
