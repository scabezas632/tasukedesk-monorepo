import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None } from '../../../shared/kernel/result.js';
import { ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from '../personal-data-request-writing.js';
import type { OpenPersonalDataRequestCommand, PersonalDataRequestWritingDeps } from '../personal-data-request-writing.js';
import type { RequestDueNotice } from '../ports/privacy.notifier.js';
import { PrivacyPolicy } from '../privacy.policy.js';
import { REQUEST_REMINDER_TASK, RemindOfRequest } from '../request-reminders.js';

const [GRACE, ADA] = ['f1', 'f2'].map((n) => `019a0000-0000-7000-8000-0000000000${n}`) as [string, string];
const TASK = '019a0000-0000-7000-8000-0000000000d1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };

/** ADR-0191 §1: the bell reminds of a request seven days before it is due, two days before, and that day. */
describe('the reminders of a request about personal data', () => {
  let clock: FakeClock;
  let scheduler: InMemoryScheduler;
  let deps: PersonalDataRequestWritingDeps;
  let told: RequestDueNotice[];

  beforeEach(() => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    const ids = new FakeIdGenerator();
    scheduler = new InMemoryScheduler(ids);
    told = [];
    deps = {
      requests: new InMemoryPersonalDataRequestStore(), tickets: { findByNumber: () => Promise.resolve(None) }, policy: new PrivacyPolicy(), unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, ids), scheduler,
    };
  });

  const open = async (over: Partial<OpenPersonalDataRequestCommand> = {}) =>
    (await new OpenPersonalDataRequest(deps).execute({ actor, kind: 'ACCESS', name: 'Ana Rojas', email: 'ana@example.test', askedOn: '2027-03-10', ...over })).unwrap().requestId;
  const extend = async (requestId: string) => (await new ExtendPersonalDataRequest(deps).execute({ actor, requestId, reason: 'COMPLEX' })).unwrap();
  const planned = () => scheduler.pending().map(({ runAt }) => runAt.toISOString());
  const remind = (requestId: string, dueOn: string) =>
    new RemindOfRequest({ requests: deps.requests, officers: { officerIds: () => Promise.resolve([GRACE, ADA]) }, notifier: { remind: (notice) => Promise.resolve(void told.push(notice)) } }).execute({ tenantId: TEST_TENANT_ID, taskId: TASK, requestId, dueOn });

  it('are planned at noon of each of the three days, with nothing about the person', async () => {
    const requestId = await open();
    expect(scheduler.pending().map(({ type, payload }) => ({ type, payload }))).toEqual([7, 2, 0].map((daysLeft) => ({ type: REQUEST_REMINDER_TASK, payload: { requestId, dueOn: '2027-04-09', daysLeft } })));
    expect(planned()).toEqual(['2027-04-02T12:00:00.000Z', '2027-04-07T12:00:00.000Z', '2027-04-09T12:00:00.000Z']);
  });

  it('are not planned for a day that passed: whoever writes the request down is looking at it', async () => {
    await open({ askedOn: '2027-02-12' }); // due on March 12th
    expect(planned()).toEqual(['2027-03-12T12:00:00.000Z']);
  });

  it('are planned again when the deadline is extended, and only once however many times something else changes', async () => {
    const requestId = await open();
    await extend(requestId);
    expect(planned().slice(3)).toEqual(['2027-05-02T12:00:00.000Z', '2027-05-07T12:00:00.000Z', '2027-05-09T12:00:00.000Z']);
  });

  it('tell every officer the number and the day, and nothing about the person', async () => {
    const requestId = await open();
    await remind(requestId, '2027-04-09');
    expect(told).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, requestId, number: 'PRI-1', dueOn: '2027-04-09', recipientIds: [GRACE, ADA] }]);
  });

  it('say nothing of a day the request no longer has, of a closed one, nor of one that is not there', async () => {
    const [extended, closed] = [await open(), await open()];
    await extend(extended);
    (await new RejectPersonalDataRequest(deps).execute({ actor, requestId: closed, reason: 'WITHDRAWN' })).unwrap();
    await remind(extended, '2027-04-09');
    await remind(closed, '2027-04-09');
    await remind(TASK, '2027-04-09');
    expect(told).toEqual([]);
  });
});
