import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryServiceCatalogRepository } from '../../../../test/in-memory/in-memory-service-catalog.repository.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Bulletin } from '../../domain/bulletin.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import { AnnounceDraft } from '../announce-draft.js';
import type { IncidentDraftNotice } from '../ports/bulletin.notifier.js';

const [ADA, GRACE, TASK, IBUILDER, AGILICE] = ['f1', 'f2', 'd1', 'b1', 'b2'].map((end) => `019a0000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];
/** «Ingreso» of the two groups, five more of iBuilder and one without a group. */
const COMPONENTS = [['Ingreso', IBUILDER], ['Ingreso', AGILICE], ['App Onsite', IBUILDER], ['Facturas', IBUILDER], ['Correo', null], ['Documentos', IBUILDER], ['Reportes', IBUILDER]] as const;
const idOf = (at: number): string => `019a0000-0000-7000-8000-0000000000c${at}`;

/** ADR-0173 §6: «Crea un borrador y avisa a quien publica.» */
describe('the notice of a draft that an alert left', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] } });
  const since = new Date('2026-12-27T12:12:00.000Z');
  let bulletins: InMemoryBulletinStore;
  let catalogs: InMemoryServiceCatalogRepository;
  let told: IncidentDraftNotice[];

  beforeEach(async () => {
    [bulletins, catalogs, told] = [new InMemoryBulletinStore(), new InMemoryServiceCatalogRepository(), []];
    const group = (id: string, name: string) => ({ id, name, visibility: { kind: 'ALL' as const }, archived: false });
    const components = COMPONENTS.map(([name, groupId], at) => ({ id: idOf(at), name, description: null, groupId, visibility: groupId === null ? { kind: 'ALL' as const } : null, archived: false }));
    await catalogs.save(ServiceCatalog.fromSnapshot({ id: TEST_TENANT_ID, version: 0, groups: [group(IBUILDER, 'iBuilder'), group(AGILICE, 'Agilice')], components }));
  });

  const drafted = async (components: readonly number[]): Promise<string> => {
    const bulletin = Bulletin.prepare({ componentIds: components.map(idOf), nameOf: () => 'Otro nombre', startedAt: since }, ctx);
    await bulletins.save(bulletin);
    return bulletin.id;
  };
  const announce = (bulletinId: string) =>
    new AnnounceDraft({ bulletins, catalogs, publishers: { publisherIds: () => Promise.resolve([ADA, GRACE]) }, notifier: { announce: (notice) => Promise.resolve(void told.push(notice)) } }).execute({ tenantId: TEST_TENANT_ID, taskId: TASK, bulletinId, since });
  const few = (...names: string[]) => ({ names, more: 0 });

  it('tells everybody who publishes what fails, as it is called now, and since when', async () => {
    const bulletinId = await drafted([0, 2]);
    await announce(bulletinId);
    expect(told).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, bulletinId, recipientIds: [ADA, GRACE], components: few('Ingreso', 'App Onsite'), groups: few('iBuilder'), since }]);
  });

  it('says a name of two groups once, four names at most, and how many more there are', async () => {
    await announce(await drafted([0, 1, 2, 3, 4]));
    await announce(await drafted([0, 2, 3, 4, 5, 6]));
    expect(told.map(({ components, groups }) => [components, groups])).toEqual([
      [few('Ingreso', 'App Onsite', 'Facturas', 'Correo'), few('iBuilder', 'Agilice')],
      [{ names: ['Ingreso', 'App Onsite', 'Facturas'], more: 3 }, few('iBuilder')],
    ]);
  });

  it('says that there is no component yet, and names the one that has no group', async () => {
    await announce(await drafted([]));
    await announce(await drafted([4]));
    expect(told.map(({ components, groups }) => [components, groups])).toEqual([[few(), few()], [few('Correo'), few()]]);
  });

  it('says nothing of a draft that somebody published or discarded meanwhile, nor of one that is not there', async () => {
    const [published, discarded] = [await drafted([0]), await drafted([0])];
    for (const [id, does] of [[published, 'publish'], [discarded, 'discard']] as const) {
      const bulletin = (await bulletins.findById(id)).unwrap();
      if (does === 'discard') bulletin.discard(ctx).unwrap();
      else {
        bulletin.changeDraft({ kind: 'INCIDENT', title: 'Falla', components: [{ componentId: idOf(0), impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Revisamos.' }, { component: () => true, company: () => true }).unwrap();
        bulletin.publish(() => true, ctx).unwrap();
      }
      await bulletins.save(bulletin);
    }
    for (const id of [published, discarded, TASK]) await announce(id);
    expect(told).toEqual([]);
  });
});
