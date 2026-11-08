import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mcpSigningKeyRotationSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { MCP_KEY_ROTATION_GRACE_SECONDS } from '../src/mcp/domain/mcp-signing-key-ring.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/** ADR-0103 §3 (Firma), decided 2026-11-07: a TENANT_ADMIN rotates the organization's MCP key ring, audited through the outbox. */
describe('POST /v1/mcp-signing-keys/rotation', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;
  let admin: Record<string, string>;
  let agent: Record<string, string>;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    await Promise.all(['agents', 'outbox', 'mcp_signing_key_rings'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    const adminId = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' })).agentId;
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    agent = await tokenOf(expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' })).agentId);
  });
  const rotations = async (): Promise<unknown[]> => (await connection().collection('outbox').find({ type: 'mcp.signing-key-rotated' }).toArray()).map((row): unknown => row['payload']);

  it('rotates with a grace: the new key signs 10 minutes later, a rotation during the grace answers the waiting key, and each new key is audited once', async () => {
    const first = mcpSigningKeyRotationSchema.parse((await http.post('/v1/mcp-signing-keys/rotation').set(admin).expect(201)).body); // no ring yet: its first key signs at once
    expect(new Date(first.signsFrom).getTime()).toBe(clock.now().getTime());
    const res = await http.post('/v1/mcp-signing-keys/rotation').set(admin).expect(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const next = mcpSigningKeyRotationSchema.parse(res.body);
    expect(next.kid).not.toBe(first.kid);
    expect(new Date(next.signsFrom).getTime()).toBe(clock.now().getTime() + MCP_KEY_ROTATION_GRACE_SECONDS * 1000);
    clock.advance({ seconds: 60 });
    expect(mcpSigningKeyRotationSchema.parse((await http.post('/v1/mcp-signing-keys/rotation').set(admin).expect(201)).body)).toEqual(next);
    expect(await rotations()).toEqual([{ kid: first.kid, signsFrom: first.signsFrom }, { kid: next.kid, signsFrom: next.signsFrom }]);
    expect((await connection().collection('mcp_signing_key_rings').findOne({}))?.['keys']).toHaveLength(2);
  });

  it('is a TENANT_ADMIN\'s only: 403 for an agent, 401 without a token, and nothing rotates', async () => {
    const refused = await http.post('/v1/mcp-signing-keys/rotation').set(agent).expect(403);
    expect(problemDetailsSchema.parse(refused.body).status).toBe(403);
    await http.post('/v1/mcp-signing-keys/rotation').expect(401);
    expect(await connection().collection('mcp_signing_key_rings').countDocuments({})).toBe(0);
    expect(await rotations()).toEqual([]);
  });
});
