import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { LinearIssueStateChangeRecord, LinearIssueStateChanges } from '../../../application/ports/linear-issue-state-changes.js';

export interface LinearIssueStateChangesWorld {
  readonly changes: LinearIssueStateChanges;
  reset(): Promise<void>;
}

const CHANGE: LinearIssueStateChangeRecord = {
  key: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d|2026-11-29T12:00:00.000Z|9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03',
  ticketId: '00000000-0000-7000-8000-0000000000c1',
  linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  linearStateId: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03',
  outcome: 'APPLIED',
  recordedAt: new Date('2026-11-29T12:00:05.000Z'),
};

/** The suite both the in-memory and the Mongo record of the changes of issues' states must pass (ADR-0124 §6-§7). */
export function linearIssueStateChangesContract(make: () => Promise<LinearIssueStateChangesWorld>): void {
  let world: LinearIssueStateChangesWorld;

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('finds a recorded change by its key, and nothing for one never recorded', async () => {
    expect((await world.changes.record(CHANGE)).isOk()).toBe(true);

    expect((await world.changes.find(CHANGE.key)).unwrap()).toEqual(CHANGE);
    expect((await world.changes.find(`${CHANGE.key}x`)).isNone()).toBe(true);
  });

  it('refuses a second record of one key as a conflict, keeping the first', async () => {
    await world.changes.record(CHANGE);

    const conflict = (await world.changes.record({ ...CHANGE, outcome: 'REFUSED' })).unwrapErr();
    expect(conflict).toBeInstanceOf(ConcurrencyError);
    expect(conflict.message).toContain(CHANGE.key); // the change that collided, not its ticket (which has many changes)
    expect(conflict.message).not.toContain(CHANGE.ticketId);
    expect((await world.changes.find(CHANGE.key)).unwrap().outcome).toBe('APPLIED');
  });

  it("keeps each organization's changes apart", async () => {
    await world.changes.record(CHANGE);

    expect((await inTenant(OTHER_TENANT_ID, () => world.changes.find(CHANGE.key))).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => world.changes.record({ ...CHANGE, outcome: 'AUTHOR_UNMAPPED' }))).isOk()).toBe(true);
    expect((await world.changes.find(CHANGE.key)).unwrap().outcome).toBe('APPLIED');
  });
}
