import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoSlackNoteEchoes, SlackNoteEchoSchema } from '../mongo-slack-note-echoes.js';
import type { SlackNoteEchoDoc } from '../mongo-slack-note-echoes.js';
import { slackNoteEchoesContract } from './slack-note-echoes.contract.js';

const NOTE = '00000000-0000-7000-8000-0000000000d1';

describe('MongoSlackNoteEchoes', () => {
  let db: TestDatabase;
  let model: Model<SlackNoteEchoDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SlackNoteEchoDoc>('SlackNoteEcho', SlackNoteEchoSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  slackNoteEchoesContract(
    async () => {
      await model.deleteMany({});
      return new MongoSlackNoteEchoes(scoped(model));
    },
    (work) => inTenant(TEST_TENANT_ID, work),
  );

  it('keeps each organization apart, and forgets a mark after a day', async () => {
    await model.deleteMany({});
    const echoes = new MongoSlackNoteEchoes(scoped(model));
    await inTenant(TEST_TENANT_ID, () => echoes.remember(NOTE, 'C1', new Date('2026-10-13T12:00:00.000Z')));

    expect(await inTenant(OTHER_TENANT_ID, () => echoes.cameFrom(NOTE, 'C1'))).toBe(false);
    const ttl = (await model.collection.indexes()).find((index) => index.expireAfterSeconds !== undefined);
    expect(ttl).toMatchObject({ key: { rememberedAt: 1 }, expireAfterSeconds: 86_400 });
  });
});
