import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { BulletinClosedError, BulletinIncompleteError, InvalidBulletinDataError } from '../bulletin.errors.js';
import { Bulletin, isShown } from '../bulletin.js';
import type { BulletinStage, IncidentDescription, IncidentDraftInput, MaintenanceDraftInput, Nameable } from '../bulletin.js';
import type { Schedule } from '../schedule.js';

const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, memberships: [], teamIds: [], bulletinPublisher: true };
const clock = new FakeClock();
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });
const [LOGIN, UPLOAD] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const known: Nameable = { component: (id) => id === LOGIN || id === UPLOAD, company: () => false };

/** So many hours from now. */
const inHours = (hours: number): Date => new Date(clock.now().getTime() + hours * 3_600_000);
const waitHours = (hours: number): void => void clock.advance({ seconds: hours * 3600 });
const window = (over: Partial<Schedule> = {}): Schedule => ({ startsAt: inHours(48), endsAt: inHours(50), visibleFrom: null, ...over });
const input = (over: Partial<MaintenanceDraftInput> = {}): MaintenanceDraftInput => ({ kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: UPLOAD }], audience: { kind: 'ALL' }, schedule: window(), text: 'Vamos a ampliar el espacio.', ...over });
const incident: IncidentDraftInput & IncidentDescription = { kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId: LOGIN, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: clock.now(), stage: 'IDENTIFIED', text: 'Estamos revisando.' };
const drafted = (over: Partial<MaintenanceDraftInput> = {}) => Bulletin.draft(input(over), known, ctx()).unwrap();
const published = (over: Partial<MaintenanceDraftInput> = {}) => {
  const bulletin = drafted(over);
  bulletin.publish(known.component, ctx()).unwrap();
  return bulletin;
};
const events = (bulletin: Bulletin) =>
  bulletin.pullEvents().map((event) => {
    expect(bulletinsEventSchemas[event.type as keyof typeof bulletinsEventSchemas].safeParse(event.payload).success, event.type).toBe(true);
    return [event.type, event.payload];
  });
const written = ({ startsAt, endsAt, visibleFrom }: Schedule) => ({ startsAt: startsAt?.toISOString() ?? null, endsAt: endsAt?.toISOString() ?? null, visibleFrom: visibleFrom?.toISOString() ?? null });

describe('a draft of a maintenance (ADR-0173 §2)', () => {
  it('is born «Programada», says nothing of what fails, and may not say its hours until it is published', () => {
    const nothing = { startsAt: null, endsAt: null, visibleFrom: null };
    const bulletin = drafted({ schedule: nothing, text: '' });
    expect(bulletin.toSnapshot()).toMatchObject({ kind: 'MAINTENANCE', components: [{ componentId: UPLOAD, impact: null }], startedAt: null, schedule: nothing, draft: { stage: 'SCHEDULED', text: '' } });
    expect(bulletin.publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['text', 'startsAt', 'endsAt']));
  });

  it.each([
    ['endsAt', () => window({ endsAt: inHours(48) })],
    ['endsAt', () => window({ endsAt: inHours(47) })],
    ['visibleFrom', () => window({ visibleFrom: inHours(49) })],
  ] as const)('refuses a window with a wrong %s, also once it is published', (field, schedule) => {
    const refused = new InvalidBulletinDataError(field);
    expect(Bulletin.draft(input({ schedule: schedule() }), known, ctx()).unwrapErr()).toEqual(refused);
    expect(drafted().changeDraft(input({ schedule: schedule() }), known).unwrapErr()).toEqual(refused);
    expect(published().describe(input({ schedule: schedule() }), known, ctx()).unwrapErr()).toEqual(refused);
  });

  it('turns into an incident and back, keeping nothing of what it was', () => {
    const bulletin = Bulletin.draft(incident, known, ctx()).unwrap();
    bulletin.changeDraft(input(), known).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ kind: 'MAINTENANCE', components: [{ componentId: UPLOAD, impact: null }], startedAt: null, schedule: window(), draft: { stage: 'SCHEDULED' } });
    bulletin.changeDraft(incident, known).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ kind: 'INCIDENT', components: incident.components, startedAt: incident.startedAt, schedule: null, draft: { stage: 'IDENTIFIED' } });
  });
});

describe('a published maintenance', () => {
  it('is told with its window, which the audit keeps', () => {
    const schedule = window({ visibleFrom: inHours(24) });
    const bulletin = published({ schedule });
    expect(bulletin.toSnapshot()).toMatchObject({ startedAt: null, schedule, publishedAt: clock.now(), updates: [{ stage: 'SCHEDULED', text: 'Vamos a ampliar el espacio.' }] });
    expect(events(bulletin)).toEqual([
      ['bulletins.bulletin-published', { bulletinId: bulletin.id, kind: 'MAINTENANCE', stage: 'SCHEDULED', componentIds: [UPLOAD], audience: 'ALL', companyIds: [], schedule: written(schedule) }],
    ]);
  });

  it('may have begun when it is told, and never be over', () => {
    expect(published({ schedule: window({ startsAt: inHours(-1), endsAt: inHours(1) }) }).isOpen).toBe(true);
    expect(drafted({ schedule: window({ startsAt: inHours(-2), endsAt: inHours(0) }) }).publish(known.component, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('endsAt'));
  });

  it('never changes its stage by itself, and takes its own in any order, back included, until it ends', () => {
    const bulletin = published();
    waitHours(72);
    expect([bulletin.stage, bulletin.isOpen]).toEqual(['SCHEDULED', true]);
    for (const stage of ['IN_PROGRESS', 'SCHEDULED', 'IN_PROGRESS'] as const) bulletin.post({ stage, text: stage }, ctx()).unwrap();
    expect([bulletin.stage, bulletin.isOpen]).toEqual(['IN_PROGRESS', true]);
    bulletin.pullEvents();
    bulletin.post({ stage: 'FINISHED', text: 'Ya terminó.' }, ctx()).unwrap();
    expect([bulletin.isOpen, bulletin.toSnapshot().closedAt]).toEqual([false, clock.now()]);
    expect(events(bulletin).map(([type]) => type)).toEqual(['bulletins.bulletin-updated', 'bulletins.bulletin-closed']);
    expect(bulletin.post({ stage: 'IN_PROGRESS', text: 'Otra vez' }, ctx()).unwrapErr()).toBeInstanceOf(BulletinClosedError);
  });

  it('takes no stage of an incident, nor an incident any of a maintenance', () => {
    const told = Bulletin.draft(incident, known, ctx()).unwrap();
    told.publish(known.component, ctx()).unwrap();
    const refused = (bulletin: Bulletin, stages: readonly BulletinStage[]) => stages.map((stage) => bulletin.post({ stage, text: 'x' }, ctx()).unwrapErr());
    const wrong = new InvalidBulletinDataError('stage');
    expect(refused(published(), ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'])).toEqual(Array(4).fill(wrong));
    expect(refused(told, ['SCHEDULED', 'IN_PROGRESS', 'FINISHED'])).toEqual(Array(3).fill(wrong));
  });

  it('moves its window while it is open, says so once, and always has one', () => {
    const bulletin = published();
    bulletin.pullEvents();
    bulletin.describe(input(), known, ctx()).unwrap();
    expect(events(bulletin)).toEqual([]);
    const later = window({ startsAt: inHours(-3), endsAt: inHours(1), visibleFrom: inHours(-4) });
    bulletin.describe(input({ schedule: later }), known, ctx()).unwrap();
    expect([bulletin.toSnapshot().schedule, events(bulletin)]).toEqual([later, [['bulletins.bulletin-changed', { bulletinId: bulletin.id, componentIds: [UPLOAD], audience: 'ALL', companyIds: [], schedule: written(later) }]]]);
    for (const field of ['startsAt', 'endsAt'] as const) expect(bulletin.describe(input({ schedule: { ...later, visibleFrom: null, [field]: null } }), known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError(field));
  });

  // One that takes longer than it said is over by its own hour, and still open.
  it('keeps an end that already came, and is not given another one that did', () => {
    const bulletin = published();
    const { startsAt, endsAt } = bulletin.toSnapshot().schedule!;
    waitHours(60);
    const change = (over: Partial<Schedule>) => bulletin.describe(input({ title: 'Sigue en curso', schedule: { startsAt, endsAt, visibleFrom: null, ...over } }), known, ctx());
    change({}).unwrap();
    change({ startsAt: inHours(-13) }).unwrap();
    for (const hours of [-9, 0]) expect(change({ endsAt: inHours(hours) }).unwrapErr()).toEqual(new InvalidBulletinDataError('endsAt'));
    change({ endsAt: inHours(1) }).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Sigue en curso', schedule: { startsAt, endsAt: inHours(1) } });
  });

  it('is a maintenance for good, and once it ends only its title is corrected', () => {
    const bulletin = published();
    expect(bulletin.describe(incident, known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
    const { schedule } = bulletin.toSnapshot();
    bulletin.post({ stage: 'FINISHED', text: 'Listo' }, ctx()).unwrap();
    expect(bulletin.describe(input({ schedule: window({ endsAt: inHours(60) }) }), known, ctx()).unwrapErr()).toBeInstanceOf(BulletinClosedError);
    bulletin.describe(input({ title: 'Corregido', schedule: schedule! }), known, ctx()).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Corregido', schedule });
  });

  it('reads back as it was written, and never as half of each kind', () => {
    const snapshot = published({ schedule: window({ visibleFrom: inHours(1) }) }).toSnapshot();
    expect(Bulletin.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
    const told = Bulletin.draft(incident, known, ctx()).unwrap().toSnapshot();
    const halves = [
      { ...snapshot, schedule: null },
      { ...snapshot, schedule: window({ endsAt: null }) },
      { ...snapshot, startedAt: clock.now() },
      { ...snapshot, components: [{ componentId: UPLOAD, impact: 'DOWN' as const }] },
      { ...snapshot, updates: snapshot.updates.map((update) => ({ ...update, stage: 'IDENTIFIED' as const })) },
      { ...told, schedule: window() },
      { ...snapshot, createdBy: null }, // the monitoring prepares incidents only
      { ...told, draft: { stage: 'SCHEDULED' as const, text: '' } },
    ];
    for (const half of halves) expect(() => Bulletin.fromSnapshot(half), JSON.stringify(half)).toThrow('invariants');
  });
});

describe('since when the customers see it (ADR-0173 §2)', () => {
  const seen = (bulletin: Bulletin) => isShown(bulletin.toSnapshot(), clock.now());

  it('is since it is published, for an incident too, and never a draft', () => {
    const told = Bulletin.draft(incident, known, ctx()).unwrap();
    expect([seen(drafted()), seen(told), seen(published())]).toEqual([false, false, true]);
    told.publish(known.component, ctx()).unwrap();
    expect(seen(told)).toBe(true);
  });

  it('is from the day that was chosen, at its hour', () => {
    const bulletin = published({ schedule: window({ visibleFrom: inHours(24) }) });
    waitHours(23);
    expect(seen(bulletin)).toBe(false);
    waitHours(1);
    expect(seen(bulletin)).toBe(true);
  });

  it('is before that day when it begins before, and goes on when it is put off again', () => {
    const bulletin = published({ schedule: window({ visibleFrom: inHours(24) }) });
    bulletin.post({ stage: 'SCHEDULED', text: 'Sigue en pie' }, ctx()).unwrap();
    expect(seen(bulletin)).toBe(false);
    waitHours(1);
    bulletin.post({ stage: 'IN_PROGRESS', text: 'Empezamos antes' }, ctx()).unwrap();
    expect(seen(bulletin)).toBe(true);
    bulletin.post({ stage: 'SCHEDULED', text: 'Seguimos mañana' }, ctx()).unwrap();
    expect(seen(bulletin)).toBe(true);
    bulletin.post({ stage: 'FINISHED', text: 'Terminó' }, ctx()).unwrap();
    expect(seen(bulletin)).toBe(true);
  });

  it('is never when it was called off before anybody could see it', () => {
    const bulletin = published({ schedule: window({ visibleFrom: inHours(24) }) });
    bulletin.post({ stage: 'FINISHED', text: 'No se hará' }, ctx()).unwrap();
    waitHours(30);
    expect(seen(bulletin)).toBe(false);
  });
});

/** ADR-0173 §2: «Una mantención no cambia de etapa sola. Al llegar la hora, el panel lo recuerda a quien publica.» */
describe('the hours whoever publishes is reminded of', () => {
  it('are its start while nobody said that it began, and its end while it is open', () => {
    const bulletin = published();
    const [start, end] = [{ moment: 'START', at: inHours(48) }, { moment: 'END', at: inHours(50) }];
    const after = (stage: BulletinStage) => {
      bulletin.post({ stage, text: stage }, ctx()).unwrap();
      return bulletin.reminders;
    };
    expect(bulletin.reminders).toEqual([start, end]);
    expect([after('IN_PROGRESS'), after('SCHEDULED'), after('FINISHED')]).toEqual([[end], [start, end], []]);
  });

  it('are none of a draft, nor of an incident', () => {
    const told = Bulletin.draft(incident, known, ctx()).unwrap();
    told.publish(known.component, ctx()).unwrap();
    expect([drafted().reminders, told.reminders]).toEqual([[], []]);
  });

  it('knows who published it, whoever wrote it or updated it', () => {
    const other = contexts.create({ actor: { ...actor, agentId: '019a0000-0000-7000-8000-0000000000f2' } });
    const bulletin = Bulletin.draft(input(), known, other).unwrap();
    expect(bulletin.publishedBy).toBeNull();
    bulletin.publish(known.component, ctx()).unwrap();
    bulletin.post({ stage: 'IN_PROGRESS', text: 'Empezamos' }, other).unwrap();
    expect(bulletin.publishedBy).toBe('019a0000-0000-7000-8000-0000000000f1');
  });
});

describe('who said that it happens to them too', () => {
  it('is nobody in a maintenance: it has nothing to forget nor to count', () => {
    const bulletin = published();
    bulletin.post({ stage: 'FINISHED', text: 'Listo' }, ctx()).unwrap();
    bulletin.keepAffected(3);
    expect([bulletin.forgetsAffectedAt, bulletin.toSnapshot().affectedTotal]).toEqual([null, null]);
  });
});
