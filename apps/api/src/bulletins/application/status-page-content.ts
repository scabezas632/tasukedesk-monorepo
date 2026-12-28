import { isFor } from '../domain/audience.js';
import type { BulletinKind, BulletinSnapshot, BulletinStage, ComponentImpact } from '../domain/bulletin.js';
import { stateOf } from '../domain/component-state.js';
import type { ComponentState } from '../domain/component-state.js';
import type { ServiceCatalogSnapshot, ServiceComponentSnapshot } from '../domain/service-catalog.js';
import type { StatusPages } from '../domain/status-pages.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import { toldBulletins } from './told-bulletins.js';

/** ADR-0173 §8: how long a public page goes on telling what is over. */
const PAST_SHOWN_MS = 90 * 24 * 60 * 60 * 1000;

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
  readonly components: ReadonlyArray<{ readonly name: string; readonly state: ComponentState }>;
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
}

/** ADR-0173 §8: a page shows only what is for every customer. What is for some companies is not for whoever reads a page without saying who they are. */
export const toldToEverybody = async (reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>, now: Date): Promise<readonly BulletinSnapshot[]> =>
  (await toldBulletins(reader, { now, closedForMs: PAST_SHOWN_MS })).filter(({ audience }) => isFor(audience, null));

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

const underWay = ({ kind, updates }: BulletinSnapshot): boolean => kind === 'INCIDENT' || updates.at(-1)?.stage === 'IN_PROGRESS';

function pageBulletinOf({ kind, title, startedAt, schedule, closedAt, updates }: BulletinSnapshot, components: StatusPageBulletin['components']): StatusPageBulletin {
  const { startsAt, endsAt } = schedule ?? { startsAt: null, endsAt: null };
  return {
    kind, title, components, closedAt,
    startedAt: startedAt ?? updates.find(({ stage }) => stage === 'IN_PROGRESS')?.at ?? null,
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
      const component = facts.catalog.components.find(({ id }) => id === componentId);
      const system = component === undefined ? undefined : systems.find((one) => one.groupId === component.groupId);
      return component === undefined || system === undefined ? [] : [{ name: component.name, systemName: systems.length > 1 ? system.name : null, impact }];
    });
    return components.length === 0 ? [] : [{ bulletin, shown: pageBulletinOf(bulletin, components) }];
  });
  const open = told.filter(({ bulletin }) => bulletin.closedAt === null);
  const now = open.filter(({ bulletin }) => underWay(bulletin)).map(({ shown }) => shown);
  const states = open.map(({ bulletin }) => bulletin);
  return {
    name: groupId === null ? null : (systems[0]?.name ?? null),
    systems: systems.map(({ name, components }) => ({ name, components: components.map((component) => ({ name: component.name, state: stateOf(component.id, states) })) })),
    open: [...now.filter(({ kind }) => kind === 'INCIDENT'), ...now.filter(({ kind }) => kind === 'MAINTENANCE')],
    scheduled: open.filter(({ bulletin }) => !underWay(bulletin)).map(({ shown }) => shown).sort((a, b) => time(a.schedule?.startsAt) - time(b.schedule?.startsAt)),
    past: told.filter(({ bulletin }) => bulletin.closedAt !== null).map(({ shown }) => shown).sort((a, b) => time(b.startedAt ?? b.closedAt) - time(a.startedAt ?? a.closedAt)),
  };
}
