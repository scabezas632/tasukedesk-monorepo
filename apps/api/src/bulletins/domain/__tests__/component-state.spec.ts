import { describe, expect, it } from 'vitest';
import type { BulletinSnapshot, BulletinStage, ComponentImpact } from '../bulletin.js';
import { stateOf, worstState } from '../component-state.js';

const [LOGIN, UPLOAD] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const told = (stage: BulletinStage, impact: ComponentImpact | null, componentId = LOGIN) => ({ components: [{ componentId, impact }], updates: [{ stage }] }) as unknown as BulletinSnapshot;

/** ADR-0173 §3: Operativo < En mantención < Con problemas < Caído, from what was told and is still open. */
describe('the state of a component', () => {
  it.each([
    ['OPERATIONAL', []],
    ['OPERATIONAL', [told('IDENTIFIED', 'DOWN', UPLOAD)]],
    ['OPERATIONAL', [told('SCHEDULED', null)]],
    ['MAINTENANCE', [told('IN_PROGRESS', null)]],
    ['MAINTENANCE', [told('IN_PROGRESS', null), told('SCHEDULED', null)]],
    ['DEGRADED', [told('MONITORING', 'DEGRADED'), told('IN_PROGRESS', null)]],
    ['DOWN', [told('IN_PROGRESS', null), told('INVESTIGATING', 'DOWN'), told('MONITORING', 'DEGRADED')]],
  ] as const)('is %s', (state, open) => {
    expect(stateOf(LOGIN, open)).toBe(state);
  });

  it('is the worst of its components for a group', () => {
    expect([worstState([]), worstState(['OPERATIONAL', 'MAINTENANCE']), worstState(['MAINTENANCE', 'DEGRADED', 'OPERATIONAL'])]).toEqual(['OPERATIONAL', 'MAINTENANCE', 'DEGRADED']);
  });
});
