import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduledTaskHandler } from '../../../../shared/application/scheduled-task-handler.js';
import { FREEZE_MISSING_TICKETS_TASK } from '../../../application/freezing.js';
import { FreezeMissingTicketsTaskHandler } from '../freeze-missing-tickets.task-handler.js';

const NOW = new Date('2027-03-10T15:10:00.000Z');

it('looks for the tickets of who is frozen that have no mark, as of when it runs (privacy.freeze-missing-tickets, ADR-0191 §5)', async () => {
  const asked: unknown[] = [];
  const handler = new FreezeMissingTicketsTaskHandler({ execute: (at) => Promise.resolve(void asked.push(at)) }, new FakeClock(NOW));
  expect(handler.type).toBe(FREEZE_MISSING_TICKETS_TASK);
  const run = { id: '019a0000-0000-7000-8000-0000000000d1', type: FREEZE_MISSING_TICKETS_TASK, tenantId: TEST_TENANT_ID, payload: {}, attempt: 1, runAt: new Date('2027-03-10T15:09:00.000Z') };
  expect(await (handler as ScheduledTaskHandler).handle(run)).toEqual({ kind: 'COMPLETED' });
  expect(asked).toEqual([NOW]);
});
