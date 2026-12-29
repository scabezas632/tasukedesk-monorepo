import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { WRITE_CAPTIONS_ATTEMPTS, WRITE_CAPTIONS_TASK } from '../../../application/caption-generation.js';
import type { WriteCaptionsRun, WriteGeneratedCaptions } from '../../../application/caption-generation.js';
import { WriteCaptionsTaskHandler } from '../write-captions.task-handler.js';

const [PRODUCT, VIDEO, GENERATION] = ['aa', 'd1', 'f1'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];
const SINCE = '2026-12-29T12:00:00.000Z';
const PAYLOAD = { productId: PRODUCT, videoId: VIDEO, generationId: GENERATION, since: SINCE };
const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 't1', type: WRITE_CAPTIONS_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 3, runAt: new Date(SINCE) });

function recording() {
  const runs: WriteCaptionsRun[] = [];
  const write = { execute: (run: WriteCaptionsRun) => (runs.push(run), Promise.resolve(TaskOutcome.rescheduled(new Date(1)))) } as unknown as WriteGeneratedCaptions;
  return { runs, handler: new WriteCaptionsTaskHandler(write) };
}

describe('the scheduled writing of the subtitles of a video (ADR-0179 §7)', () => {
  it('hands the task to who writes them, with its try, and answers what that decided', async () => {
    const { runs, handler } = recording();
    expect(await handler.handle(runOf(PAYLOAD))).toEqual(TaskOutcome.rescheduled(new Date(1)));
    expect(runs).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT, videoId: VIDEO, generationId: GENERATION, since: new Date(SINCE), attempt: 3 }]);
    expect(handler).toMatchObject({ type: WRITE_CAPTIONS_TASK, retry: { maxAttempts: WRITE_CAPTIONS_ATTEMPTS } });
  });

  it.each([
    ['nothing', {}],
    ['an id that is not one', { ...PAYLOAD, videoId: 'nada' }],
    ['a moment that is not one', { ...PAYLOAD, since: 'ayer' }],
    ['something else', { ...PAYLOAD, text: 'Hola' }],
  ])('refuses for good a task with %s, without writing', async (_name, payload) => {
    const { runs, handler } = recording();
    await expect(handler.handle(runOf(payload))).rejects.toMatchObject({ name: 'PermanentHandlerError', code: 'INVALID_PAYLOAD' });
    expect(runs).toEqual([]);
  });
});
