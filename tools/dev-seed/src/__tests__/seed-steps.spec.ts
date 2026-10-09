import type { WorkflowVersionTransitionsItem } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { nextWorkflow, StatusNotFoundError, statusIdsOf } from '../seed-config.js';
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

describe('statusIdsOf', () => {
  const status = (id: string, category: Status['category'], syncRole: Status['syncRole'] = null, archived = false): Status => ({ id, name: id, category, syncRole, archived });
  const catalog: Status[] = [
    status('new', 'NEW'),
    status('ip', 'OPEN', 'REOPEN'),
    status('wc', 'WAITING_CUSTOMER'),
    status('ir', 'ON_HOLD', 'INTERNAL_REVIEW'),
    status('so', 'SOLVED'),
    status('cl', 'CLOSED'),
    status('cu', 'ON_HOLD'),
  ];

  it('finds each status by its role or category, leaving out the product status', () => {
    expect(statusIdsOf(catalog, 'cu', 'prod')).toEqual({ inProgress: 'ip', waitingCustomer: 'wc', internalReview: 'ir', custom: 'cu', solved: 'so', closed: 'cl' });
  });

  it('skips an archived status', () => {
    const withArchived = [status('old', 'SOLVED', null, true), ...catalog];
    expect(statusIdsOf(withArchived, 'cu', 'prod').solved).toBe('so');
  });

  it('names what is missing and in which product, with ids only', () => {
    const without = catalog.filter((s) => s.id !== 'ir');
    const attempt = (): unknown => statusIdsOf(without, 'cu', 'prod-1');
    expect(attempt).toThrow(StatusNotFoundError);
    expect(attempt).toThrow('status for role INTERNAL_REVIEW not found in product prod-1');
    expect(() => statusIdsOf(catalog.filter((s) => s.id !== 'cl'), 'cu', 'prod-1')).toThrow('status for category CLOSED not found in product prod-1');
  });
});
