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
