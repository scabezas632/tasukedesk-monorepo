import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_USED_INTERVAL_MS } from '../src/identity/application/authenticate-api-key.js';
import { CreateApiKey } from '../src/identity/application/create-api-key.js';
import { RevokeApiKey } from '../src/identity/application/revoke-api-key.js';
import { API_KEY_REPOSITORY } from '../src/identity/api-key.tokens.js';
import type { ApiKeyRepository } from '../src/identity/domain/api-key.repository.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { API_KEY_HEADER } from '../src/identity/infrastructure/http/api-key.header.js';
import { ApiKeyGuard, CurrentService, RequireScopes } from '../src/identity/infrastructure/http/api-key.guard.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

// In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
const START = new Date('2036-06-01T12:00:00.000Z');
/** The `lastUsedAt` write is fire-and-forget: the test proves that it happens, not that it is fast (`vi.waitFor` defaults to a 1 s bound a starved machine can exceed). */
const ARRIVES = { timeout: 20_000, interval: 25 } as const;
/** The secret part of `tsk_<16 hex>_<secret>`. Never `split('_')`: base64url secrets contain `_` themselves. */
const secretOf = (key: string): string => /^tsk_[0-9a-f]{16}_(.+)$/.exec(key)?.[1] as string;
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** Test-only routes: they prove the guard, `@RequireScopes` and `@CurrentService()`; they are not part of the production app. */
@Controller({ path: 'probe/service', version: '1' })
@UseGuards(ApiKeyGuard)
class ServiceProbeController {
  @Get('open')
  open(@CurrentService() actor: ActorRef): ActorRef {
    return actor;
  }

  @Get('tickets')
  @RequireScopes('tickets:read')
  tickets(@CurrentService() actor: ActorRef): ActorRef {
    return actor;
  }

  @Get('both')
  @RequireScopes('tickets:read', 'analytics:read')
  both(@CurrentService() actor: ActorRef): ActorRef {
    return actor;
  }
}

describe('service API keys through the app (ADR-0016, ADR-0017)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let product: string; // a real product: a key is only issued for one that exists
  let readKey: { apiKeyId: string; key: string };
  let analyticsKey: { apiKeyId: string; key: string };
  const lines: string[] = [];

  const get = (path: string, key: string | undefined, headers: Record<string, string> = {}) => {
    const req = http.get(`/v1/probe/service/${path}`);
    for (const [name, value] of Object.entries(headers)) req.set(name, value);
    return key === undefined ? req : req.set(API_KEY_HEADER, key);
  };
  const lastUsedAt = async (apiKeyId: string): Promise<Date | null> => {
    const doc = await testApp.get<Connection>(MONGO_CONNECTION).collection('api_keys').findOne({ _id: toBinary(apiKeyId) }, { projection: { lastUsedAt: 1 } });
    return (doc?.['lastUsedAt'] as Date | null | undefined) ?? null;
  };

  beforeAll(async () => {
    clock = new FakeClock(START);
    testApp = await createTestApp({ clock, ids: new FakeIdGenerator(), imports: [IdentityModule], controllers: [ServiceProbeController] });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['api_keys', 'products', 'outbox', 'inbox', 'audit_entries'].map((name) => testApp.get<Connection>(MONGO_CONNECTION).collection(name).deleteMany({})));
    product = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false })).productId;
    const create = testApp.get(CreateApiKey);
    readKey = expectOk(await create.execute({ actor: admin, productId: product, label: 'Tickets reader', scopes: ['tickets:read'] }));
    analyticsKey = expectOk(await create.execute({ actor: admin, productId: product, label: 'KPIs', scopes: ['analytics:read'] }));
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() });
  });

  it('uses the very header name the SDK sends', () => {
    const sdk = readFileSync(new URL('../../../packages/sdk/src/http/client-context.ts', import.meta.url), 'utf8');
    expect(/API_KEY_HEADER = '([^']+)'/.exec(sdk)?.[1]).toBe(API_KEY_HEADER);
  });

  it('authenticates a valid key and hands the use cases a SERVICE actor with the product and the scopes of the key', async () => {
    const res = await get('tickets', readKey.key).expect(200);
    expect(res.body).toEqual({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: product, apiKeyId: readKey.apiKeyId, scopes: ['tickets:read'] });
    expect(JSON.stringify(res.body)).not.toContain(secretOf(readKey.key));
  });

  describe('rejects with one opaque 401 problem and a challenge', () => {
    const expectOpaque = (res: request.Response) => {
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.headers['www-authenticate']).toBe('ApiKey');
      const { status, title, detail, code } = problemDetailsSchema.parse(res.body);
      return { status, title, detail, code };
    };

    it('for a missing, malformed, unknown, wrong-secret or revoked key: the same body every time', async () => {
      const revoked = expectOk(await testApp.get(CreateApiKey).execute({ actor: admin, productId: product, label: 'Old', scopes: ['tickets:read'] }));
      expectOk(await testApp.get(RevokeApiKey).execute({ actor: admin, apiKeyId: revoked.apiKeyId }));
      const [, prefix] = /^tsk_([0-9a-f]{16})_/.exec(readKey.key) as RegExpExecArray;
      const attempts: Array<string | undefined> = [undefined, 'garbage', `tsk_0000000000000000_${'A'.repeat(43)}`, `tsk_${prefix}_${'A'.repeat(43)}`, revoked.key];
      const bodies = [];
      for (const attempt of attempts) bodies.push(expectOpaque(await get('open', attempt).expect(401)));
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      expect(bodies[0]).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    it('for a request that carries an Origin header, even with a valid key: keys are server-to-server only', async () => {
      const body = expectOpaque(await get('open', readKey.key, { Origin: 'https://evil.example.test' }).expect(401));
      expect(body).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
      expect(lines.join('\n')).toContain('reason=BROWSER_ORIGIN');
    });

    it('for a key sent twice: Node merges repeated headers into one string, which is not shaped like a key', async () => {
      const body = expectOpaque(await http.get('/v1/probe/service/open').set(API_KEY_HEADER, [readKey.key, readKey.key] as unknown as string).expect(401));
      expect(body).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
      expect(lines.join('\n')).toContain('reason=MALFORMED_TOKEN');
    });

    it('for a key sent as a Bearer token, and for a Tasuke agent token sent as a key', async () => {
      expectOpaque(await http.get('/v1/probe/service/open').set('Authorization', `Bearer ${readKey.key}`).expect(401));
      expectOpaque(await get('open', 'a.b.c').expect(401));
    });
  });

  describe('@RequireScopes', () => {
    it('answers a 403 INSUFFICIENT_SCOPE problem naming the required scopes, never the key', async () => {
      const res = await get('tickets', analyticsKey.key).expect(403);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 403, code: 'INSUFFICIENT_SCOPE', detail: 'This action requires the scope tickets:read' });
      expect(JSON.stringify(res.body)).not.toContain(analyticsKey.key);
    });

    it('requires every listed scope, not any of them', async () => {
      await get('both', readKey.key).expect(403);
      await get('both', analyticsKey.key).expect(403);
    });

    it('lets a key through on a route that asks for no scope', async () => {
      await get('open', analyticsKey.key).expect(200);
    });
  });

  describe('lastUsedAt', () => {
    it('is written after the response, once, and not again within the interval', async () => {
      const touch = vi.spyOn(testApp.get<ApiKeyRepository>(API_KEY_REPOSITORY), 'touchLastUsed');
      expect(await lastUsedAt(readKey.apiKeyId)).toBeNull();
      await get('tickets', readKey.key).expect(200);
      await vi.waitFor(async () => expect(await lastUsedAt(readKey.apiKeyId)).toEqual(START), ARRIVES);
      clock.advance({ milliseconds: LAST_USED_INTERVAL_MS / 2 });
      for (let i = 0; i < 5; i += 1) await get('tickets', readKey.key).expect(200);
      // The write is attempted synchronously while the request is handled, so this count is final once the responses
      // arrived: no sleeping to "prove" that nothing happens.
      expect(touch).toHaveBeenCalledTimes(1);
      expect(await lastUsedAt(readKey.apiKeyId)).toEqual(START);
      clock.advance({ milliseconds: LAST_USED_INTERVAL_MS });
      await get('tickets', readKey.key).expect(200);
      expect(touch).toHaveBeenCalledTimes(2);
      await vi.waitFor(async () => expect(await lastUsedAt(readKey.apiKeyId)).toEqual(clock.now()), ARRIVES);
    });
  });

  it('never logs the key, its secret, its hash or the header, only constant reason codes', async () => {
    const secret = secretOf(readKey.key);
    const hash = createHash('sha256').update(secret).digest('hex');
    await get('tickets', readKey.key).expect(200);
    await get('tickets', analyticsKey.key).expect(403);
    await get('open', `tsk_0000000000000000_${'B'.repeat(43)}`).expect(401);
    await get('open', readKey.key, { Origin: 'https://evil.example.test' }).expect(401);
    const everything = lines.join('\n');
    expect(everything).toContain('reason=');
    expect(everything).not.toMatch(new RegExp(`${readKey.key}|${secret}|${hash}|${analyticsKey.key}|${'B'.repeat(43)}|x-api-key|tsk_`, 'i'));
  });
});
