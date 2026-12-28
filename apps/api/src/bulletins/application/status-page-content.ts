import { MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import { isFor } from '../domain/audience.js';
import { beganAt } from '../domain/bulletin.js';
import type { BulletinKind, BulletinSnapshot, BulletinStage, ComponentImpact } from '../domain/bulletin.js';
import { DAYS_TOLD, daysOf, isStillTold, stateOf } from '../domain/component-state.js';
import type { ComponentState } from '../domain/component-state.js';
import type { ServiceCatalogSnapshot, ServiceComponentSnapshot } from '../domain/service-catalog.js';
import type { StatusPages } from '../domain/status-pages.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import { toldBulletins } from './told-bulletins.js';

/** ADR-0173 §8: how far back to read what a public page goes on telling once it is over. One day more than those, since they are days of its zone and one of them may last 25 hours. */
const PAST_READ_MS = (DAYS_TOLD + 1) * MS_PER_DAY;

/** The zone of the hours and the days of a page: whoever turned on the first one may have had none to say. */
export const zoneOf = ({ timeZone }: Pick<StatusPages, 'timeZone'>): string => timeZone ?? 'UTC';

export interface StatusPageBulletin {
  readonly kind: BulletinKind;
  readonly title: string;
  /** Only those of the page. `systemName` only in a page of several systems, and `impact` only in an incident. */
  readonly components: ReadonlyArray<{ readonly name: string; readonly systemName: string | null; readonly impact: ComponentImpact | null }>;
  /** Since when it fails, or when the maintenance really began: `null` while nobody said so. */
  readonly startedAt: Date | null;
  /** The hours a maintenance was told for. */
  readonly schedule: { readonly startsAt: Date; readonly endsAt: Date } | null;
  readonly closedAt: Date | null;
  /** Newest first. */
  readonly updates: ReadonlyArray<{ readonly stage: BulletinStage; readonly text: string; readonly at: Date; readonly edited: boolean }>;
}

export interface StatusPageSystem {
  /** `null`: the components without a group. */
  readonly name: string | null;
  /** `days`: how each of the last 90 was told, the oldest first, only while the organization chooses the bars. */
  readonly components: ReadonlyArray<{ readonly name: string; readonly state: ComponentState; readonly days?: readonly ComponentState[] }>;
}

/** What a public page says: never who wrote it, whom it is for, since when it is seen nor that there is anything else. */
export interface StatusPageContent {
  /** Whose page it is: `null`, the general one. */
  readonly name: string | null;
  readonly systems: readonly StatusPageSystem[];
  /** What happens now: the incidents, and then the maintenances that began. */
  readonly open: readonly StatusPageBulletin[];
  /** The maintenances to come, the one that starts first before. */
  readonly scheduled: readonly StatusPageBulletin[];
  /** What was closed in the last 90 days, the last one that happened first. */
  readonly past: readonly StatusPageBulletin[];
}

/** What the pages of an organization are made of. */
export interface StatusPageFacts {
  readonly pages: StatusPages;
  readonly catalog: Pick<ServiceCatalogSnapshot, 'groups' | 'components'>;
  /** What was told to every customer. */
  readonly told: readonly BulletinSnapshot[];
  /** When that was read. */
  readonly now: Date;
}

/** ADR-0173 §8: a page shows only what is for every customer. What is for some companies is not for whoever reads a page without saying who they are. */
export const toldToEverybody = async (reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>, now: Date): Promise<readonly BulletinSnapshot[]> =>
  (await toldBulletins(reader, { now, closedForMs: PAST_READ_MS })).filter(({ audience }) => isFor(audience, null));

interface System {
  readonly groupId: string | null;
  readonly name: string | null;
  readonly components: readonly ServiceComponentSnapshot[];
}

/** THE question of what a page may name: its group, or in the general one every group whose page is on. One without components in use, as every archived one, has nothing to show and is not there. */
function systemsOf({ pages, catalog }: Pick<StatusPageFacts, 'pages' | 'catalog'>, groupId: string | null): readonly System[] {
  const groups = catalog.groups.filter(({ id }) => (groupId === null ? pages.isOn(id) : id === groupId));
  const ungrouped = groupId === null && pages.showsUngrouped ? [{ id: null, name: null }] : [];
  return [...groups, ...ungrouped]
    .map(({ id, name }) => ({ groupId: id, name, components: catalog.components.filter((component) => !component.archived && component.groupId === id) }))
    .filter(({ components }) => components.length > 0);
}

/** A component that a bulletin affects, with its system in the page: `undefined` when the page names neither. One that was archived since goes on being of its group, so what was told of it stays told. */
function namedIn(systems: readonly System[], { components }: StatusPageFacts['catalog'], componentId: string): { readonly component: ServiceComponentSnapshot; readonly system: System } | undefined {
  const component = components.find(({ id }) => id === componentId);
  const system = component && systems.find(({ groupId }) => groupId === component.groupId);
  return component && system && { component, system };
}

/** A public page that is on and has something to show, and what it tells of a bulletin. */
export interface StatusPageOfBulletin {
  /** `null`, as its name: the general one. */
  readonly groupId: string | null;
  readonly name: string | null;
  /** The components of the bulletin that it names. */
  readonly componentIds: readonly string[];
  /** Whether it tells the bulletin: with one of its components, and only what is for every customer. */
  readonly shown: boolean;
}

/** Where a bulletin is told, or would be once it is published: the pages of the groups, in the order of the catalog, and then the general one. */
export function statusPagesOf({ pages, catalog }: Pick<StatusPageFacts, 'pages' | 'catalog'>, { components, audience }: Pick<BulletinSnapshot, 'components' | 'audience'>): readonly StatusPageOfBulletin[] {
  return [...catalog.groups, { id: null, name: null }].flatMap(({ id: groupId, name }) => {
    const systems = pages.isOn(groupId) ? systemsOf({ pages, catalog }, groupId) : [];
    const componentIds = components.map(({ componentId }) => componentId).filter((id) => namedIn(systems, catalog, id) !== undefined);
    return systems.length === 0 ? [] : [{ groupId, name, componentIds, shown: componentIds.length > 0 && isFor(audience, null) }];
  });
}

const underWay = ({ kind, updates }: BulletinSnapshot): boolean => kind === 'INCIDENT' || updates.at(-1)?.stage === 'IN_PROGRESS';

function pageBulletinOf(bulletin: BulletinSnapshot, components: StatusPageBulletin['components']): StatusPageBulletin {
  const { kind, title, schedule, closedAt, updates } = bulletin;
  const { startsAt, endsAt } = schedule ?? { startsAt: null, endsAt: null };
  return {
    kind, title, components, closedAt,
    startedAt: beganAt(bulletin),
    schedule: startsAt === null || endsAt === null ? null : { startsAt, endsAt },
    updates: updates.map(({ stage, text, at, editedAt }) => ({ stage, text, at, edited: editedAt !== null })).reverse(),
  };
}

const time = (date: Date | null | undefined): number => date?.getTime() ?? 0;

/**
 * ADR-0173 §8: what the page of a group shows, or the general one (`null`), whether it is on or not; `undefined` when it has no component to show. The customers of a system must never
 * read of another: a bulletin comes only when it names a component of the page, with those of the page only, and how each one is comes from the bulletins of the page alone.
 */
export function statusPageContent(facts: StatusPageFacts, groupId: string | null): StatusPageContent | undefined {
  const systems = systemsOf(facts, groupId);
  if (systems.length === 0) return undefined;
  const told = facts.told.flatMap((bulletin) => {
    const components = bulletin.components.flatMap(({ componentId, impact }) => {
      const named = namedIn(systems, facts.catalog, componentId);
      return named === undefined ? [] : [{ name: named.component.name, systemName: systems.length > 1 ? named.system.name : null, impact }];
    });
    return components.length === 0 ? [] : [{ bulletin, shown: pageBulletinOf(bulletin, components) }];
  });
  const open = told.filter(({ bulletin }) => bulletin.closedAt === null);
  const now = open.filter(({ bulletin }) => underWay(bulletin)).map(({ shown }) => shown);
  const states = open.map(({ bulletin }) => bulletin);
  const read = { timeZone: zoneOf(facts.pages), now: facts.now };
  const daysTold = ({ id }: ServiceComponentSnapshot) => (facts.pages.history === 'BARS' ? { days: daysOf(id, told.map(({ bulletin }) => bulletin), read) } : {});
  return {
    name: groupId === null ? null : (systems[0]?.name ?? null),
    systems: systems.map(({ name, components }) => ({ name, components: components.map((component) => ({ name: component.name, state: stateOf(component.id, states), ...daysTold(component) })) })),
    open: [...now.filter(({ kind }) => kind === 'INCIDENT'), ...now.filter(({ kind }) => kind === 'MAINTENANCE')],
    scheduled: open.filter(({ bulletin }) => !underWay(bulletin)).map(({ shown }) => shown).sort((a, b) => time(a.schedule?.startsAt) - time(b.schedule?.startsAt)),
    past: told.filter(({ bulletin }) => bulletin.closedAt !== null && isStillTold(bulletin, read)).map(({ shown }) => shown).sort((a, b) => time(b.startedAt ?? b.closedAt) - time(a.startedAt ?? a.closedAt)),
  };
}
