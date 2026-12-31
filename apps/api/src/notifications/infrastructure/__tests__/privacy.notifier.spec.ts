import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { NotificationsPrivacyNotifier } from '../privacy.notifier.js';

const [GRACE, ADA, TASK, REQUEST] = ['a1', 'a2', 'd1', 'b1'].map((n) => `00000000-0000-7000-8000-0000000000${n}`) as [string, string, string, string];

/** ADR-0191 §1, §4: a request that is about to be due, and an erasure that needs somebody, in the bell of every officer. */
describe('NotificationsPrivacyNotifier', () => {
  it('gives each of them one notice by task, without a ticket, and announces it with ids and the kind only', async () => {
    const [clock, ids, store, events] = [new FakeClock(), new FakeIdGenerator(), new InMemoryAgentNotifications(), new InMemoryEventRecorder()];
    const notifier = new NotificationsPrivacyNotifier({ notifications: store, clock, ids, announcing: { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) } });
    const personalDataRequest = { requestId: REQUEST, number: 'PRI-12', dueOn: '2027-04-09' };
    for (let twice = 0; twice < 2; twice += 1) await notifier.remind({ tenantId: TEST_TENANT_ID, taskId: TASK, recipientIds: [GRACE, ADA], ...personalDataRequest });
    const about = { kind: 'PERSONAL_DATA_REQUEST_DUE', ticketId: null, ticketNumber: null, productId: null, personalDataRequest, readAt: null };
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: GRACE, ...about }), expect.objectContaining({ recipientId: ADA, ...about })]);
    expect(events.events.map(({ payload }) => payload)).toEqual(store.all().map(({ id, recipientId }) => ({ noticeId: id, recipientId, kind: 'PERSONAL_DATA_REQUEST_DUE' })));
  });

  it('tells each of them once how an erasure is, by task', async () => {
    const [clock, ids, store, events] = [new FakeClock(), new FakeIdGenerator(), new InMemoryAgentNotifications(), new InMemoryEventRecorder()];
    const notifier = new NotificationsPrivacyNotifier({ notifications: store, clock, ids, announcing: { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) } });
    const personalDataErasure = { requestId: REQUEST, number: 'PRI-12', outcome: 'STOPPED' } as const;
    for (let twice = 0; twice < 2; twice += 1) await notifier.tellErasure({ tenantId: TEST_TENANT_ID, taskId: TASK, recipientIds: [GRACE, ADA], ...personalDataErasure });
    const about = { kind: 'PERSONAL_DATA_ERASURE', ticketId: null, ticketNumber: null, productId: null, personalDataErasure, readAt: null };
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: GRACE, ...about }), expect.objectContaining({ recipientId: ADA, ...about })]);
    expect(events.events).toHaveLength(2);
  });
});
