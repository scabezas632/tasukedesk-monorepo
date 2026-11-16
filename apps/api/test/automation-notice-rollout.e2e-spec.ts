import { automationRuleListSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MigrationDb } from '../src/shared/infrastructure/migrations/migration.js';
import { automationNoticeRules } from '../src/shared/infrastructure/migrations/scripts/2026-10-25-004-automation-notice-rules.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';
import { configureLegacyNotice } from './support/legacy-notice-settings.js';

/**
 * ADR-0085 §9, the rolling update from v0.5.0: the migration stores a notice rule that was on pending activation (this release runs it, v0.5.0 never does),
 * and the post-rollout step it schedules an hour later activates it and seeds the products a process of v0.5.0 created meanwhile.
 */
describe('the rollout of the pre-created notice rules through the app: automations.finish-notice-rule-rollout', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  let admin: Headers;
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  beforeEach(async () => {
    await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_notice_rule_seeds', 'automation_example_seeds', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    admin = await world.productAdminOf(w.productA);
  });

  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const acknowledgementOf = async (productId: string) => w.connection.collection('automation_rules').findOne({ productId: toBinary(productId), name: 'Acuse de recibo' });

  it('runs a migrated rule that was on from the start, then makes it plain enabled and seeds a product nobody seeded, once', async () => {
    await configureLegacyNotice(w.app, 'acknowledgement', w.productA, { enabled: true, template: 'Recibimos {{ticket.number}}' });
    await automationNoticeRules.up(w.connection.db as MigrationDb);

    expect(await acknowledgementOf(w.productA)).toMatchObject({ enabled: false, activation: 'PENDING' }); // what v0.5.0 reads: off
    const list = automationRuleListSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/automation-rules`), admin).expect(200)).body);
    expect(list.items.find((rule) => rule.name === 'Acuse de recibo')).toMatchObject({ enabled: true }); // this release: on

    // A product a process of v0.5.0 created after the migration: the event of its creation reached v0.5.0's handlers only.
    const { id: billing } = (await w.as(w.http.post('/v1/products'), world.owner).send({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }).expect(201)).body as { id: string };
    expect(await w.count('automation_rules', { productId: toBinary(billing) })).toBe(0);

    const tasks = await w.connection.collection('scheduled_tasks').find({ type: 'automations.finish-notice-rule-rollout' }).toArray();
    expect(tasks).toHaveLength(1);
    await w.connection.collection('scheduled_tasks').updateMany({ type: 'automations.finish-notice-rule-rollout' }, { $set: { runAt: w.clock.now() } }); // an hour later
    expect(await runner.runDue()).toBeGreaterThan(0);

    const activated = await acknowledgementOf(w.productA);
    expect(activated).toMatchObject({ enabled: true });
    expect(activated).not.toHaveProperty('activation');
    // The two notice rules, «Aviso al mover» and «Aviso al dividir» (ADR-0095 sections 6 and 10), and the example.
    expect(await w.count('automation_rules', { productId: toBinary(billing) })).toBe(5);
    // The product the migration seeded before ADR-0095 is caught up with «Aviso al mover» and «Aviso al dividir», ON.
    expect(await w.connection.collection('automation_rules').findOne({ productId: toBinary(w.productA), name: 'Aviso al mover' })).toMatchObject({ enabled: true });
    expect(await w.connection.collection('scheduled_tasks').findOne({ type: 'automations.finish-notice-rule-rollout' })).toMatchObject({ status: 'COMPLETED' });
    await settle(); // the event of its creation, delivered now, seeds nothing again
    expect(await w.count('automation_rules', { productId: toBinary(billing) })).toBe(5);
  });
});
