import { dayOfWall, wallOf } from '../../shared/kernel/zoned-time.js';
import { beganAt } from './bulletin.js';
import type { BulletinSnapshot, ComponentImpact } from './bulletin.js';

/** ADR-0173 §3: «Operativo» means that no problem was told, not that anything was measured. `MAINTENANCE`: one that was told is under way, which is milder than a failure. */
export type ComponentState = 'OPERATIONAL' | 'MAINTENANCE' | ComponentImpact;

const RANK = { OPERATIONAL: 0, MAINTENANCE: 1, DEGRADED: 2, DOWN: 3 } as const satisfies Record<ComponentState, number>;

export const worstState = (states: readonly ComponentState[]): ComponentState => states.reduce((worst, state) => (RANK[state] > RANK[worst] ? state : worst), 'OPERATIONAL' as ComponentState);

/** The state of a component, from the open published bulletins that name it. A maintenance changes nothing until somebody says that it began. */
export function stateOf(componentId: string, open: readonly BulletinSnapshot[]): ComponentState {
  return worstState(
    open.flatMap(({ components, updates }) => components.filter((c) => c.componentId === componentId).map((c) => c.impact ?? (updates.at(-1)?.stage === 'IN_PROGRESS' ? 'MAINTENANCE' : 'OPERATIONAL'))),
  );
}

/** How many days back a public page tells, today among them. */
export const DAYS_TOLD = 90;

/** When those days are read, and the zone they are of: a day begins at its midnight, and some have an hour more or less. */
interface DaysRead {
  readonly timeZone: string;
  readonly now: Date;
}

const dayAt = ({ timeZone }: DaysRead, instant: number): number => dayOfWall(wallOf(timeZone, instant));
const firstDay = (read: DaysRead): number => dayAt(read, read.now.getTime()) - DAYS_TOLD + 1;
/** What ended at midnight was not there on the day that began then. */
const lastDayOf = (bulletin: BulletinSnapshot, read: DaysRead): number => dayAt(read, Math.max(beganAt(bulletin)?.getTime() ?? -Infinity, (bulletin.closedAt ?? read.now).getTime() - 1));

/** Whether a bulletin was still there on one of those days, so the list of a page tells it for as long as the bars mark it. */
export const isStillTold = (bulletin: BulletinSnapshot, read: DaysRead): boolean => lastDayOf(bulletin, read) >= firstDay(read);

/**
 * ADR-0173 §8: the worst that was told of a component on each of the last `DAYS_TOLD` days of a zone, the oldest first. `OPERATIONAL` is a day of which nothing was told, not one that anybody
 * measured. What lasted several days was on all of them as its bulletin says now: how it was on each one is not kept.
 */
export function daysOf(componentId: string, told: readonly BulletinSnapshot[], read: DaysRead): readonly ComponentState[] {
  const periods = told.flatMap((bulletin) => {
    const named = bulletin.components.find((component) => component.componentId === componentId);
    const began = beganAt(bulletin);
    return named === undefined || began === null ? [] : [{ state: named.impact ?? ('MAINTENANCE' as const), from: dayAt(read, began.getTime()), to: lastDayOf(bulletin, read) }];
  });
  const first = firstDay(read);
  return Array.from({ length: DAYS_TOLD }, (_, index) => worstState(periods.filter(({ from, to }) => from <= first + index && first + index <= to).map(({ state }) => state)));
}
