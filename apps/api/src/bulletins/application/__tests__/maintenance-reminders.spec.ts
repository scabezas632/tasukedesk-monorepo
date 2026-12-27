import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinCompanies } from '../../../../test/in-memory/in-memory-bulletin-companies.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryMonitoredServiceStore } from '../../../../test/in-memory/in-memory-monitored-service.store.js';
import { InMemoryMonitoringAlertStore } from '../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetDirectory } from '../../../../test/in-memory/in-memory-widget-directory.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { BulletinStage, MaintenanceDraftInput } from '../../domain/bulletin.js';
import type { Schedule } from '../../domain/schedule.js';
import { ChangeBulletin, CreateBulletinDraft, PostBulletinUpdate, PublishBulletin } from '../bulletin-writing.js';
import type { BulletinWritingDeps } from '../bulletin-writing.js';
import { BulletinPolicy } from '../bulletin.policy.js';
import { MAINTENANCE_REMINDER_TASK, RemindOfMaintenance } from '../maintenance-reminders.js';
import type { RemindOfMaintenanceCommand } from '../maintenance-reminders.js';
import type { MaintenanceNotice } from '../ports/bulletin.notifier.js';
import { CreateServiceComponent } from '../service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../service-catalog.policy.js';

const [GRACE, ADA, LINUS] = ['f1', 'f2', 'f3'].map((n) => `019a0000-0000-7000-8000-0000000000${n}`) as [string, string, string];
const TASK = '019a0000-0000-7000-8000-0000000000d1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [], teamIds: [], bulletinPublisher: true };

/** ADR-0173 §2: «Al llegar la hora, el panel lo recuerda a quien publica.» */
describe('the reminders of a maintenance', () => {
  let clock: FakeClock;
  let scheduler: InMemoryScheduler;
  let deps: BulletinWritingDeps;
  let publishers: string[];
  let told: MaintenanceNotice[];
  let component: string;

  beforeEach(async () => {
    clock = new FakeClock();
    const ids = new FakeIdGenerator();
    const contexts = new DefaultDomainContextFactory(clock, ids);
    scheduler = new InMemoryScheduler(ids);
    const shared = { bulletins: new InMemoryBulletinStore(), catalogs: new InMemoryServiceCatalogRepository(), unitOfWork: new InMemoryUnitOfWork(), contexts };
    const monitoring = { alerted: shared.bulletins, alerts: new InMemoryMonitoringAlertStore(), services: new InMemoryMonitoredServiceStore() };
    deps = { ...shared, ...monitoring, companies: new InMemoryBulletinCompanies(), policy: new BulletinPolicy(), scheduler };
    const catalog = new CreateServiceComponent({ ...shared, widgets: new InMemoryWidgetDirectory([]), policy: new ServiceCatalogPolicy() });
    component = (await catalog.execute({ actor: { ...actor, tenantAdmin: true }, name: 'Documentos' })).unwrap().componentId;
    publishers = [ADA, GRACE];
    told = [];
  });

  const inHours = (hours: number): Date => new Date(clock.now().getTime() + hours * 3_600_000);
  const maintenance = (schedule: Partial<Schedule> = {}): MaintenanceDraftInput => ({
    kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: component }], audience: { kind: 'ALL' }, schedule: { startsAt: inHours(48), endsAt: inHours(50), visibleFrom: null, ...schedule }, text: 'Vamos a ampliar el espacio.',
  });
  const draft = async (from: Parameters<CreateBulletinDraft['execute']>[0]['draft'] = maintenance()) => (await new CreateBulletinDraft(deps).execute({ actor, draft: from })).unwrap().bulletinId;
  const publish = async (from?: Parameters<typeof draft>[0]) => {
    const bulletinId = await draft(from);
    (await new PublishBulletin(deps).execute({ actor, bulletinId, version: 1 })).unwrap();
    return bulletinId;
  };
  const post = async (bulletinId: string, stage: BulletinStage, version = 2) => (await new PostBulletinUpdate(deps).execute({ actor, bulletinId, version, update: { stage, text: stage } })).unwrap();
  const scheduled = () => scheduler.pending().map(({ type, payload, runAt }) => ({ type, payload, runAt }));
  const taskOf = (bulletinId: string, moment: 'START' | 'END', at: Date) => ({ type: MAINTENANCE_REMINDER_TASK, payload: { bulletinId, moment, at: at.toISOString() }, runAt: at });
  const remind = (command: Pick<RemindOfMaintenanceCommand, 'bulletinId' | 'moment' | 'at'>) =>
    new RemindOfMaintenance({ bulletins: deps.bulletins, publishers: { publisherIds: () => Promise.resolve(publishers) }, notifier: { remind: (notice) => Promise.resolve(void told.push(notice)) } }).execute({ tenantId: TEST_TENANT_ID, taskId: TASK, ...command });

  it('are planned at its start and at its end when it is published, never before', async () => {
    const bulletinId = await draft();
    expect(scheduled()).toEqual([]);
    (await new PublishBulletin(deps).execute({ actor, bulletinId, version: 1 })).unwrap();
    expect(scheduled()).toEqual([taskOf(bulletinId, 'START', inHours(48)), taskOf(bulletinId, 'END', inHours(50))]);
  });

  it('are none for an incident, nor for an hour that passed: whoever publishes it late is looking at it', async () => {
    await publish({ kind: 'INCIDENT', title: 'Falla', components: [{ componentId: component, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Revisamos.' });
    const late = await publish(maintenance({ startsAt: inHours(-1), endsAt: inHours(1) }));
    expect(scheduled()).toEqual([taskOf(late, 'END', inHours(1))]);
  });

  it('tell who published it that it has to begin, and that it has to end', async () => {
    const [bulletinId, start, end] = [await publish(), inHours(48), inHours(50)];
    await remind({ bulletinId, moment: 'START', at: start });
    await post(bulletinId, 'IN_PROGRESS');
    await remind({ bulletinId, moment: 'END', at: end });
    const notice = { tenantId: TEST_TENANT_ID, taskId: TASK, bulletinId, title: 'Mantención de documentos', recipientIds: [GRACE] };
    expect(told).toEqual([{ ...notice, moment: 'START' }, { ...notice, moment: 'END' }]);
  });

  it('say nothing of what somebody already said, nor of a bulletin that is not there', async () => {
    const [bulletinId, start, end] = [await publish(), inHours(48), inHours(50)];
    await post(bulletinId, 'IN_PROGRESS');
    await remind({ bulletinId, moment: 'START', at: start });
    await post(bulletinId, 'FINISHED', 3);
    await remind({ bulletinId, moment: 'END', at: end });
    await remind({ bulletinId: TASK, moment: 'START', at: start });
    expect(told).toEqual([]);
  });

  it('follow its hours when they move: the one it no longer has says nothing', async () => {
    const [bulletinId, before] = [await publish(), inHours(48)];
    (await new ChangeBulletin(deps).execute({ actor, bulletinId, version: 2, description: maintenance({ startsAt: inHours(49) }) })).unwrap();
    expect(scheduled()).toEqual([taskOf(bulletinId, 'START', before), taskOf(bulletinId, 'END', inHours(50)), taskOf(bulletinId, 'START', inHours(49))]);
    await remind({ bulletinId, moment: 'START', at: before });
    expect(told).toEqual([]);
    await remind({ bulletinId, moment: 'START', at: inHours(49) });
    expect(told).toHaveLength(1);
  });

  it('come back with the stage: one put off after it began is «Programada» again', async () => {
    const bulletinId = await publish();
    await post(bulletinId, 'IN_PROGRESS');
    (await new ChangeBulletin(deps).execute({ actor, bulletinId, version: 3, description: maintenance({ startsAt: inHours(72), endsAt: inHours(73) }) })).unwrap();
    expect(scheduled()).not.toContainEqual(taskOf(bulletinId, 'START', inHours(72)));
    await post(bulletinId, 'SCHEDULED', 4);
    expect(scheduled()).toContainEqual(taskOf(bulletinId, 'START', inHours(72)));
  });

  it('reach everybody who publishes when who published it no longer can', async () => {
    const [bulletinId, at] = [await publish(), inHours(48)];
    publishers = [ADA, LINUS];
    await remind({ bulletinId, moment: 'START', at });
    expect(told.map((notice) => notice.recipientIds)).toEqual([[ADA, LINUS]]);
  });
});
