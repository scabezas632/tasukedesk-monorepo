import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { DISCARD_RECOVERED_DRAFT_TASK } from '../../../application/recovered-drafts.js';
import type { DiscardRecoveredDraft } from '../../../application/recovered-drafts.js';
import { DiscardRecoveredDraftTaskHandler } from '../discard-recovered-draft.task-handler.js';

const [TASK, BULLETIN, STALE] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1', '019a0000-0000-7000-8000-0000000000b2'];

describe('DiscardRecoveredDraftTaskHandler (bulletins.discard-recovered-draft, ADR-0173 §6)', () => {
  const asked: unknown[] = [];
  const discard = (command: { readonly bulletinId: string }) => {
    asked.push(command);
    return Promise.resolve(command.bulletinId === STALE ? Err(new ConcurrencyError('Bulletin', STALE)) : Ok(undefined));
  };
  const handler = new DiscardRecoveredDraftTaskHandler({ execute: discard } as unknown as DiscardRecoveredDraft);
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: DISCARD_RECOVERED_DRAFT_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-12-28T12:00:00.000Z') });

  it('discards the draft of the task, in its organization, and runs again when somebody changed it meanwhile', async () => {
    expect(await handler.handle(run({ bulletinId: BULLETIN }))).toEqual({ kind: 'COMPLETED' });
    expect(await handler.handle(run({ bulletinId: STALE }))).toEqual({ kind: 'RETRY' });
    expect(asked).toEqual([{ tenantId: TEST_TENANT_ID, bulletinId: BULLETIN }, { tenantId: TEST_TENANT_ID, bulletinId: STALE }]);
  });

  it.each([
    ['no bulletin', {}],
    ['a bulletin that is no id', { bulletinId: 'x' }],
    ['something else', { bulletinId: BULLETIN, title: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
