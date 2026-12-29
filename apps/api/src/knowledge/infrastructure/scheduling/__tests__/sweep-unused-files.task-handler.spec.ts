import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduledTaskRun, TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { WriteGeneratedCaptions } from '../../../application/caption-generation.js';
import type { SweepUnusedArticleFiles } from '../../../application/sweep-unused-article-files.js';
import type { ArticleFileKind } from '../../../domain/article-file.js';
import { KnowledgeTaskRegistration, SweepUnusedFilesTaskHandler } from '../sweep-unused-files.task-handler.js';

const runOf = (tenantId: TenantId, payload: Record<string, unknown> = {}): ScheduledTaskRun => ({ id: 't1', type: 'knowledge.sweep-unused-images', tenantId, payload, attempt: 1, runAt: new Date(0) });

/** A sweep that writes down the tenants it was asked for. */
function recording(kind: ArticleFileKind = 'image'): { readonly tenants: TenantId[]; readonly sweep: SweepUnusedArticleFiles } {
  const tenants: TenantId[] = [];
  const execute = (tenantId: TenantId): Promise<TaskOutcome> => {
    tenants.push(tenantId);
    return Promise.resolve({ kind: 'RESCHEDULED', runAt: new Date(1) });
  };
  return { tenants, sweep: { kind, execute } as unknown as SweepUnusedArticleFiles };
}

describe('the scheduled sweep of the files nobody names (ADR-0170 §1)', () => {
  it('sweeps in the tenant of the task and answers what the sweep decided', async () => {
    const { tenants, sweep } = recording();
    expect(await new SweepUnusedFilesTaskHandler(sweep).handle(runOf(OTHER_TENANT_ID))).toEqual({ kind: 'RESCHEDULED', runAt: new Date(1) });
    expect(tenants).toEqual([OTHER_TENANT_ID]);
  });

  it('refuses a task with a payload for good, without sweeping', async () => {
    const { tenants, sweep } = recording();
    await expect(new SweepUnusedFilesTaskHandler(sweep).handle(runOf(TEST_TENANT_ID, { imageId: 'x' }))).rejects.toMatchObject({ name: 'PermanentHandlerError', code: 'INVALID_PAYLOAD' });
    expect(tenants).toEqual([]);
  });

  it('is registered for each kind when the module starts', async () => {
    const [tasks, images, videos, captions] = [new ScheduledTaskHandlerRegistry(), recording(), recording('video'), recording('captions')];
    new KnowledgeTaskRegistration(tasks, { image: images.sweep, video: videos.sweep, captions: captions.sweep }, {} as WriteGeneratedCaptions).onModuleInit();
    await tasks.handlerFor('knowledge.sweep-unused-images')?.handle(runOf(TEST_TENANT_ID));
    await tasks.handlerFor('knowledge.sweep-unused-videos')?.handle(runOf(OTHER_TENANT_ID));
    await tasks.handlerFor('knowledge.sweep-unused-captions')?.handle(runOf(TEST_TENANT_ID));
    expect(tasks.handlerFor('knowledge.write-captions')).toBeDefined();
    expect([images.tenants, videos.tenants, captions.tenants]).toEqual([[TEST_TENANT_ID], [OTHER_TENANT_ID], [TEST_TENANT_ID]]);
  });
});
