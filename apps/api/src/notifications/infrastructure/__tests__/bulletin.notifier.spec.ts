import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { IncidentDraftNotice, MaintenanceNotice } from '../../../bulletins/application/ports/bulletin.notifier.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { NotificationsBulletinNotifier } from '../bulletin.notifier.js';

const [GRACE, ADA, TASK, BULLETIN] = ['a1', 'a2', 'd1', 'b1'].map((n) => `00000000-0000-7000-8000-0000000000${n}`) as [string, string, string, string];
const maintenance = { bulletinId: BULLETIN, title: 'Mantención de documentos', moment: 'START' } as const;

/** ADR-0173 §2, §6: the hour of a maintenance and the draft of an alert, in the bell of whoever publishes. */
describe('NotificationsBulletinNotifier', () => {
  let store: InMemoryAgentNotifications;
  let events: InMemoryEventRecorder;
  let notifier: NotificationsBulletinNotifier;
  const notice = (over: Partial<MaintenanceNotice> = {}): MaintenanceNotice => ({ tenantId: TEST_TENANT_ID, taskId: TASK, recipientIds: [GRACE, ADA], ...maintenance, ...over });

  beforeEach(() => {
    const [clock, ids] = [new FakeClock(), new FakeIdGenerator()];
    store = new InMemoryAgentNotifications();
    events = new InMemoryEventRecorder();
    notifier = new NotificationsBulletinNotifier({ notifications: store, clock, ids, announcing: { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) } });
  });

  it('gives each of them a notice of its own, without a ticket, and announces it with ids and the kind only', async () => {
    await notifier.remind(notice());
    const about = { kind: 'MAINTENANCE_DUE', ticketId: null, ticketNumber: null, productId: null, maintenance, readAt: null };
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: GRACE, ...about }), expect.objectContaining({ recipientId: ADA, ...about })]);
    expect(events.events.map(({ type, payload, actor }) => ({ type, payload, actor: actor.type }))).toEqual(
      store.all().map(({ id, recipientId }) => ({ type: 'notifications.agent-notified', payload: { noticeId: id, recipientId, kind: 'MAINTENANCE_DUE' }, actor: 'SYSTEM' })),
    );
  });

  it('tells each of them once by the same task, and again by another', async () => {
    await notifier.remind(notice({ recipientIds: [GRACE] }));
    await notifier.remind(notice());
    expect(store.all().map((row) => row.recipientId)).toEqual([GRACE, ADA]);
    await notifier.remind(notice({ recipientIds: [GRACE], taskId: '00000000-0000-7000-8000-0000000000d2', moment: 'END' }));
    expect(store.all().map((row) => row.maintenance?.moment)).toEqual(['START', 'START', 'END']);
  });

  it('tells each of them once that an alert left a draft, what fails and since when', async () => {
    const incident = { bulletinId: BULLETIN, components: { names: ['Ingreso', 'App Onsite'], more: 0 }, groups: { names: ['iBuilder'], more: 0 }, since: new Date('2026-12-27T12:12:00.000Z') };
    const drafted: IncidentDraftNotice = { tenantId: TEST_TENANT_ID, taskId: TASK, recipientIds: [GRACE, ADA], ...incident };
    for (let twice = 0; twice < 2; twice += 1) await notifier.announce(drafted);
    const about = { kind: 'INCIDENT_DRAFTED', ticketId: null, ticketNumber: null, productId: null, incident, readAt: null };
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: GRACE, ...about }), expect.objectContaining({ recipientId: ADA, ...about })]);
    expect(events.events.map(({ payload }) => payload)).toEqual(store.all().map(({ id, recipientId }) => ({ noticeId: id, recipientId, kind: 'INCIDENT_DRAFTED' })));
  });
});
