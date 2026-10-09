import type { WorkflowVersionTransitionsItem } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { nextWorkflow } from '../seed-config.js';
import type { StatusIds } from '../seed-config.js';
import { statusPath } from '../seed-tickets.js';

const statuses: StatusIds = { inProgress: 'ip', waitingCustomer: 'wc', internalReview: 'ir', custom: 'cu', solved: 'so', closed: 'cl' };

describe('statusPath', () => {
  it.each([
    ['NEW', []],
    ['OPEN', ['ip']],
    ['WAITING_CUSTOMER', ['ip', 'wc']],
    ['ON_HOLD', ['ip', 'ir']],
    ['CUSTOM', ['ip', 'cu']],
    ['SOLVED', ['ip', 'so']],
    ['CLOSED', ['ip', 'so', 'cl']],
  ] as const)('goes to %s along the edges of the default workflow', (target, path) => {
    expect(statusPath(target, statuses)).toEqual(path);
  });
});

describe('nextWorkflow', () => {
  const current: WorkflowVersionTransitionsItem[] = [
    { fromStatusId: 'so', toStatusId: 'cl', conditions: { assigneeOnly: false, minimumRole: null, teamIds: [] }, validators: [] },
    { fromStatusId: 'ip', toStatusId: 'so', conditions: { assigneeOnly: true, minimumRole: 'SUPERVISOR', teamIds: ['t1'] }, validators: ['NO_OPEN_ESCALATIONS'] },
  ];

  it('keeps every transition of the version it is based on, with its conditions and validators', () => {
    const next = nextWorkflow(current, 'ip', 'cu');
    expect(next.slice(0, 2)).toEqual([
      { fromStatusId: 'so', toStatusId: 'cl', conditions: { assigneeOnly: false, teamIds: [] }, validators: [] },
      { fromStatusId: 'ip', toStatusId: 'so', conditions: { assigneeOnly: true, minimumRole: 'SUPERVISOR', teamIds: ['t1'] }, validators: ['NO_OPEN_ESCALATIONS'] },
    ]);
  });

  it('adds the way into the product status and the way back', () => {
    expect(nextWorkflow(current, 'ip', 'cu').slice(2)).toEqual([
      { fromStatusId: 'ip', toStatusId: 'cu' },
      { fromStatusId: 'cu', toStatusId: 'ip' },
    ]);
  });
});
