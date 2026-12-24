import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduledTaskRun, TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { SWEEP_UNUSED_IMAGES_TASK } from '../../../application/sweep-unused-article-images.js';
import type { SweepUnusedArticleImages } from '../../../application/sweep-unused-article-images.js';
import { KnowledgeTaskRegistration, SweepUnusedImagesTaskHandler } from '../sweep-unused-images.task-handler.js';

const runOf = (tenantId: TenantId, payload: Record<string, unknown> = {}): ScheduledTaskRun => ({ id: 't1', type: SWEEP_UNUSED_IMAGES_TASK, tenantId, payload, attempt: 1, runAt: new Date(0) });

/** A sweep that writes down the tenants it was asked for. */
function recording(): { readonly tenants: TenantId[]; readonly sweep: SweepUnusedArticleImages } {
  const tenants: TenantId[] = [];
  const execute = (tenantId: TenantId): Promise<TaskOutcome> => {
    tenants.push(tenantId);
    return Promise.resolve({ kind: 'RESCHEDULED', runAt: new Date(1) });
  };
  return { tenants, sweep: { execute } as unknown as SweepUnusedArticleImages };
}

describe('the scheduled sweep of the images nobody names (ADR-0170 §1)', () => {
  it('sweeps in the tenant of the task and answers what the sweep decided', async () => {
    const { tenants, sweep } = recording();
    expect(await new SweepUnusedImagesTaskHandler(sweep).handle(runOf(OTHER_TENANT_ID))).toEqual({ kind: 'RESCHEDULED', runAt: new Date(1) });
    expect(tenants).toEqual([OTHER_TENANT_ID]);
  });

  it('refuses a task with a payload for good, without sweeping', async () => {
    const { tenants, sweep } = recording();
    await expect(new SweepUnusedImagesTaskHandler(sweep).handle(runOf(TEST_TENANT_ID, { imageId: 'x' }))).rejects.toMatchObject({ name: 'PermanentHandlerError', code: 'INVALID_PAYLOAD' });
    expect(tenants).toEqual([]);
  });

  it('is registered when the module starts', () => {
    const tasks = new ScheduledTaskHandlerRegistry();
    new KnowledgeTaskRegistration(tasks, recording().sweep).onModuleInit();
    expect(tasks.handlerFor(SWEEP_UNUSED_IMAGES_TASK)).toBeInstanceOf(SweepUnusedImagesTaskHandler);
  });
});
