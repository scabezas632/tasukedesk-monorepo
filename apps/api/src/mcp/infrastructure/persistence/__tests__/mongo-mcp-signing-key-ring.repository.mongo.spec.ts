import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped } from '../../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { McpSigningKeyRing } from '../../../domain/mcp-signing-key-ring.js';
import { MongoMcpSigningKeyRingRepository } from '../mongo-mcp-signing-key-ring.repository.js';
import { McpSigningKeyRingSchema } from '../mcp-signing-key-ring.schema.js';
import type { McpSigningKeyRingDoc } from '../mcp-signing-key-ring.schema.js';
import { mcpSigningKeyRingRepositoryContract } from './mcp-signing-key-ring.repository.contract.js';

describe('MongoMcpSigningKeyRingRepository (ADR-0103 §3, Firma)', () => {
  let db: TestDatabase;
  let rings: Model<McpSigningKeyRingDoc>;
  let repository: MongoMcpSigningKeyRingRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    rings = db.connection.model<McpSigningKeyRingDoc>('McpSigningKeyRing', McpSigningKeyRingSchema);
    await rings.init();
    repository = new MongoMcpSigningKeyRingRepository(scoped(rings));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await rings.deleteMany({});
  };

  mcpSigningKeyRingRepositoryContract(() => Promise.resolve({ repository, reset }));

  it('stores only the sealed private key next to the public JWK', async () => {
    await reset();
    const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
    const publicJwk = { kty: 'OKP', crv: 'Ed25519', x: 'x-k1', kid: 'k1', alg: 'EdDSA', use: 'sig' };
    expectOk(await repository.save(McpSigningKeyRing.first('00000000-0000-7000-8000-0000000000a1', { kid: 'k1', publicJwk, privateKey: 'v1.sealed' as SealedSecret, createdAt: clock.now() }, clock.now())));

    const raw = await rings.collection.findOne({});
    expect(raw?.keys).toEqual([{ kid: 'k1', publicJwk, privateKey: 'v1.sealed', createdAt: clock.now(), signsFrom: clock.now() }]);
  });

  it('fails loudly on a stored ring without keys instead of making one up', async () => {
    await reset();
    const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
    const publicJwk = { kty: 'OKP', crv: 'Ed25519', x: 'x-k1', kid: 'k1', alg: 'EdDSA', use: 'sig' };
    expectOk(await repository.save(McpSigningKeyRing.first('00000000-0000-7000-8000-0000000000a1', { kid: 'k1', publicJwk, privateKey: 'v1.sealed' as SealedSecret, createdAt: clock.now() }, clock.now())));
    await rings.collection.updateOne({}, { $set: { keys: [] } });

    await expect(repository.find()).rejects.toThrow('is corrupt');
  });
});
