import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryLinearWebhookDeliveries } from '../../../../../test/fakes/in-memory-linear.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { PROCESS_LINEAR_WEBHOOK_TASK } from '../../../application/accept-linear-webhook.js';
import type { LinearWebhookEvent } from '../../../application/linear-webhook-events.js';
import type { LinearWebhookContext, LinearWebhookDispatcher, LinearWebhookOutcome } from '../../../application/linear-webhook-router.js';
import { LINEAR_ISSUE_RETRY } from '../linear-ticket-issue.handlers.js';
import { LINEAR_WEBHOOK_RETRY, LinearWebhookTaskHandler } from '../linear-webhook-task.handler.js';

const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const AT = new Date('2026-11-27T12:00:00.000Z');
const ISSUE: LinearWebhookEvent = { kind: 'ISSUE', action: 'update', issueId: 'i1', teamId: 't1', stateId: 's1', stateType: 'started' };

/** ADR-0124 §7: the scheduler's handler of `linear.process-webhook`, which runs the work of one accepted delivery after Linear was answered. */
describe('LinearWebhookTaskHandler', () => {
  let deliveries: InMemoryLinearWebhookDeliveries;
  let routed: Array<{ event: LinearWebhookEvent; ctx: LinearWebhookContext }>;
  let outcome: LinearWebhookOutcome;
  let logger: FakeAppLogger;
  let handler: LinearWebhookTaskHandler;

  const run = (payload: Record<string, unknown> = { deliveryId: DELIVERY }, attempt = 1): ScheduledTaskRun => ({ id: 'task-1', type: PROCESS_LINEAR_WEBHOOK_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: AT });
  const router: LinearWebhookDispatcher = {
    route: (event, ctx) => {
      routed.push({ event, ctx });
      return Promise.resolve(outcome);
    },
  };

  beforeEach(async () => {
    deliveries = new InMemoryLinearWebhookDeliveries();
    await deliveries.record({ deliveryId: DELIVERY, workspaceId: 'org-1', receivedAt: AT, event: ISSUE });
    routed = [];
    outcome = { kind: 'DONE' };
    logger = new FakeAppLogger();
    handler = new LinearWebhookTaskHandler({ deliveries, router, clock: new FakeClock(AT), logger });
  });

  it('routes the stored event with its delivery, then drops the event: done', async () => {
    expect(handler.type).toBe(PROCESS_LINEAR_WEBHOOK_TASK);

    expect(await handler.handle(run())).toEqual({ kind: 'COMPLETED' });

    expect(routed).toEqual([{ event: ISSUE, ctx: { tenantId: TEST_TENANT_ID, deliveryId: DELIVERY, workspaceId: 'org-1', receivedAt: AT } }]);
    expect((await deliveries.find(DELIVERY)).unwrap().event).toBeNull();
  });

  it('runs a processed delivery no more', async () => {
    await handler.handle(run());

    expect(await handler.handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(routed).toHaveLength(1);
  });

  it('retries when the work asks, keeping the event for the next run', async () => {
    const at = new Date('2026-11-27T12:10:00.000Z');
    outcome = { kind: 'RETRY', at };

    expect(await handler.handle(run())).toEqual({ kind: 'RETRY', at });
    expect((await deliveries.find(DELIVERY)).unwrap().event).toEqual(ISSUE);
    expect(LINEAR_WEBHOOK_RETRY.maxAttempts).toBeGreaterThan(1);
    expect(logger.warnings).toEqual([]);
  });

  it('retries on the schedule of the creation of an issue, the one policy, not a copy of it', () => {
    expect(handler.retry).toBe(LINEAR_WEBHOOK_RETRY);
    expect(LINEAR_WEBHOOK_RETRY).toBe(LINEAR_ISSUE_RETRY);
  });

  it('drops the event when the last attempt still asks for a retry: the work is given up, and the text of a comment is kept no longer', async () => {
    outcome = { kind: 'RETRY' };

    expect(await handler.handle(run(undefined, LINEAR_WEBHOOK_RETRY.maxAttempts))).toEqual({ kind: 'RETRY' });

    expect((await deliveries.find(DELIVERY)).unwrap().event).toBeNull();
    expect(logger.warnings).toEqual([{ event: 'linear_webhook_given_up', fields: { deliveryId: DELIVERY, kind: 'ISSUE' } }]);
  });

  it('is done with a delivery that is no longer kept (past its retention)', async () => {
    expect(await handler.handle(run({ deliveryId: '7c6b5a49-1a2b-4c3d-8e9f-0a1b2c3d4e5f' }))).toEqual({ kind: 'COMPLETED' });
    expect(routed).toEqual([]);
    expect(logger.infos).toEqual([{ event: 'linear_webhook_delivery_gone', fields: { deliveryId: '7c6b5a49-1a2b-4c3d-8e9f-0a1b2c3d4e5f' } }]);
  });

  it('fails at once for a payload that is not a delivery id, without echoing it', async () => {
    await expect(handler.handle(run({ deliveryId: 'grace@example.com' }))).rejects.toThrow(PermanentHandlerError);
    const error: unknown = await handler.handle(run({ deliveryId: 'grace@example.com' })).catch((caught: unknown) => caught);
    expect(String(error)).not.toContain('grace');
  });
});
