import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import type { MigrationPreview } from '../ticket-migration-view';
import { categoryChangeCount, destinationOptions, isMappingComplete, startRequestOf } from '../ticket-migration-view';

const status = (id: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name: id, category, archived: false, syncRole: null, ...extra });
const statuses: Status[] = [
  status('new', 'NEW'),
  status('prog', 'OPEN'),
  status('wait', 'WAITING_CUSTOMER'),
  status('review', 'ON_HOLD', { syncRole: 'INTERNAL_REVIEW' }),
  status('solved', 'SOLVED'),
  status('solved-2', 'SOLVED'),
  status('closed', 'CLOSED'),
  status('closed-exit', 'CLOSED'),
  status('old', 'OPEN', { archived: true }),
  status('dead-end', 'OPEN'),
];
const exit = (fromStatusId: string) => ({ fromStatusId, toStatusId: 'prog' });
const version = { transitions: [exit('new'), exit('prog'), exit('wait'), exit('solved'), exit('solved-2'), exit('closed-exit'), exit('old')] };
const ids = (options: readonly Status[]): string[] => options.map((option) => option.id);

describe('the destinations of a status that needs one', () => {
  it('are the active statuses with a step out in the target version', () => {
    expect(ids(destinationOptions('OPEN', statuses, version))).toEqual(['new', 'prog', 'wait', 'review']);
  });

  it('count a sync role as a way out, even without a step', () => {
    expect(ids(destinationOptions('OPEN', statuses, { transitions: [] }))).toEqual(['review']);
  });

  it('never include a closed status, a status without a way out or an archived one', () => {
    const options = ids(destinationOptions('OPEN', statuses, version));
    expect(options).not.toContain('closed-exit');
    expect(options).not.toContain('dead-end');
    expect(options).not.toContain('old');
  });

  it('include solved statuses only for a solved origin', () => {
    expect(ids(destinationOptions('SOLVED', statuses, version))).toEqual(['new', 'prog', 'wait', 'review', 'solved', 'solved-2']);
    expect(ids(destinationOptions('WAITING_CUSTOMER', statuses, version))).not.toContain('solved');
  });
});

const preview: MigrationPreview = {
  toVersion: 4,
  ticketCount: 30,
  statusesToMap: [
    { statusId: 'old', category: 'OPEN', ticketCount: 5 },
    { statusId: 'dead-end', category: 'SOLVED', ticketCount: 2 },
  ],
};

describe('a mapping', () => {
  it('is complete only when every status that needs a destination has one', () => {
    expect(isMappingComplete(preview, {})).toBe(false);
    expect(isMappingComplete(preview, { old: 'prog' })).toBe(false);
    expect(isMappingComplete(preview, { old: 'prog', 'dead-end': '' })).toBe(false);
    expect(isMappingComplete(preview, { old: 'prog', 'dead-end': 'solved' })).toBe(true);
    expect(isMappingComplete({ ...preview, statusesToMap: [] }, {})).toBe(true);
  });

  it('counts the tickets whose category changes, and only those', () => {
    expect(categoryChangeCount(preview, { old: 'prog', 'dead-end': 'solved' }, statuses)).toBe(0);
    expect(categoryChangeCount(preview, { old: 'wait', 'dead-end': 'solved' }, statuses)).toBe(5);
    expect(categoryChangeCount(preview, { old: 'wait', 'dead-end': 'prog' }, statuses)).toBe(7);
    expect(categoryChangeCount(preview, { 'dead-end': 'solved-2' }, statuses)).toBe(0); // an unchosen status counts for nothing
  });

  it('becomes the start request, in the order of the preview and without the unchosen ones', () => {
    expect(startRequestOf(preview, { 'dead-end': 'solved', old: 'prog' })).toEqual({
      toVersion: 4,
      statusMapping: [
        { fromStatusId: 'old', toStatusId: 'prog' },
        { fromStatusId: 'dead-end', toStatusId: 'solved' },
      ],
    });
    expect(startRequestOf(preview, { old: 'prog' }).statusMapping).toEqual([{ fromStatusId: 'old', toStatusId: 'prog' }]);
  });
});
