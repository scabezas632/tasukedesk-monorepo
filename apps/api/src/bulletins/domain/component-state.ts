import type { BulletinSnapshot, ComponentImpact } from './bulletin.js';

/** ADR-0173 §3: «Operativo» means that no problem was told, not that anything was measured. */
export type ComponentState = 'OPERATIONAL' | ComponentImpact;

const RANK = { OPERATIONAL: 0, DEGRADED: 1, DOWN: 2 } as const satisfies Record<ComponentState, number>;

export const worstState = (states: readonly ComponentState[]): ComponentState => states.reduce((worst, state) => (RANK[state] > RANK[worst] ? state : worst), 'OPERATIONAL' as ComponentState);

/** The state of a component, from the open published bulletins that name it. */
export function stateOf(componentId: string, open: readonly BulletinSnapshot[]): ComponentState {
  return worstState(open.flatMap((bulletin) => bulletin.components.filter((c) => c.componentId === componentId).map((c) => c.impact)));
}
