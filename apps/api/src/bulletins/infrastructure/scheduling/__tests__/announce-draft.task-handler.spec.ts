import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ANNOUNCE_DRAFT_TASK } from '../../../application/announce-draft.js';
import type { AnnounceDraft, AnnounceDraftCommand } from '../../../application/announce-draft.js';
import { AnnounceDraftTaskHandler } from '../announce-draft.task-handler.js';

const [TASK, BULLETIN] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1'];
const SINCE = '2026-12-27T12:12:00.000Z';

describe('AnnounceDraftTaskHandler (bulletins.announce-draft, ADR-0173 §6)', () => {
  const asked: AnnounceDraftCommand[] = [];
  const handler = new AnnounceDraftTaskHandler({ execute: (command: AnnounceDraftCommand) => Promise.resolve(void asked.push(command)) } as AnnounceDraft);
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: ANNOUNCE_DRAFT_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 2, runAt: new Date('2026-12-27T12:13:00.000Z') });

  it('tells of the draft of the task, in its organization, and completes', async () => {
    expect(await handler.handle(run({ bulletinId: BULLETIN, since: SINCE }))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, bulletinId: BULLETIN, since: new Date(SINCE) }]);
  });

  it.each([
    ['no draft', { since: SINCE }],
    ['a draft that is no id', { bulletinId: 'x', since: SINCE }],
    ['no moment', { bulletinId: BULLETIN, since: 'today' }],
    ['something else', { bulletinId: BULLETIN, since: SINCE, title: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
