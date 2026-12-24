import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { DEFAULT_FILTERS } from '../ticket-query';
import { boardColumns, columnParams, countParams, countedStatusIds, startsCollapsed } from '../kanban';

const status = (id: string, name: string, category: Status['category'], archived = false): Status => ({ id, name, category, archived, syncRole: null });
const STATUSES: Status[] = [
  status('closed', 'Cerrado', 'CLOSED'),
  status('open-b', 'En progreso', 'OPEN'),
  status('new', 'Nuevo', 'NEW'),
  status('open-a', 'Asignado', 'OPEN'),
  status('open-old', 'Antiguo', 'OPEN', true),
  status('solved', 'Resuelto', 'SOLVED'),
  status('solved-old', 'Resuelto viejo', 'SOLVED', true),
  status('wait', 'Esperando', 'WAITING_CUSTOMER'),
  status('hold', 'En pausa', 'ON_HOLD'),
];
const ids = (columns: ReturnType<typeof boardColumns>) => columns.map((column) => column.status.id);

// ADR-0064 §2: a column per active status, by category then name; archived ones only while they hold tickets; SOLVED and CLOSED start collapsed.
describe('the columns of the board', () => {
  it('has one column per active status, empty ones too, by category in the order a ticket travels and then by name', () => {
    expect(ids(boardColumns(STATUSES, { counts: {}, open: {} }))).toEqual(['new', 'open-a', 'open-b', 'wait', 'hold', 'solved', 'closed']);
  });

  it('shows an archived status only while it still holds tickets, marked as archived, after the active ones of its category', () => {
    const columns = boardColumns(STATUSES, { counts: { 'open-old': { statusId: 'open-old', count: 3, capped: false }, 'solved-old': { statusId: 'solved-old', count: 0, capped: false } }, open: {} });
    expect(ids(columns)).toEqual(['new', 'open-a', 'open-b', 'open-old', 'wait', 'hold', 'solved', 'closed']);
    expect(columns.find((column) => column.status.id === 'open-old')?.archived).toBe(true);
    expect(columns.find((column) => column.status.id === 'open-a')?.archived).toBe(false);
  });

  it('keeps only the columns of the categories the filter asks for', () => {
    expect(ids(boardColumns(STATUSES, { categories: ['OPEN'], counts: {}, open: {} }))).toEqual(['open-a', 'open-b']);
    expect(ids(boardColumns(STATUSES, { categories: ['NEW', 'OPEN'], counts: {}, open: {} }))).toEqual(['new', 'open-a', 'open-b']);
  });

  it('keeps every column when the category filter is empty, as when there is none', () => {
    expect(ids(boardColumns(STATUSES, { categories: [], counts: {}, open: {} }))).toEqual(['new', 'open-a', 'open-b', 'wait', 'hold', 'solved', 'closed']);
  });

  it('starts the SOLVED and CLOSED columns collapsed, and opens one on request', () => {
    expect(startsCollapsed('SOLVED')).toBe(true);
    expect(startsCollapsed('CLOSED')).toBe(true);
    expect(startsCollapsed('OPEN')).toBe(false);
    const columns = boardColumns(STATUSES, { counts: {}, open: { solved: true } });
    expect(columns.filter((column) => column.collapsed).map((column) => column.status.id)).toEqual(['closed']);
  });

  it('collapses any column on request', () => {
    const columns = boardColumns(STATUSES, { counts: {}, open: { 'open-a': false } });
    expect(columns.find((column) => column.status.id === 'open-a')?.collapsed).toBe(true);
  });

  // ADR-0159 §4: a column known to be empty folds by itself, still counted, so it opens when a ticket arrives; the agent can open it, and an archived status without tickets has no column.
  it('folds an active column whose count is zero, with its count, unless the agent opened it', () => {
    const counts = { 'open-a': { statusId: 'open-a', count: 0, capped: false }, 'open-b': { statusId: 'open-b', count: 1, capped: false } };
    const of = (open: Record<string, boolean>, id: string) => boardColumns(STATUSES, { counts, open }).find((column) => column.status.id === id);
    expect(of({}, 'open-a')).toMatchObject({ collapsed: true, count: { count: 0, capped: false } });
    expect(of({}, 'open-b')?.collapsed).toBe(false);
    expect(of({}, 'new')?.collapsed).toBe(false); // not counted yet: nothing says it is empty
    expect(of({ 'open-a': true }, 'open-a')).toMatchObject({ collapsed: false, count: { count: 0, capped: false } });
    expect(countedStatusIds(STATUSES, { open: {} })).toContain('open-a');
  });

  it('carries the count of a column that is open, and none for a collapsed one', () => {
    const counts = { 'open-a': { statusId: 'open-a', count: 1000, capped: true }, closed: { statusId: 'closed', count: 7, capped: false } };
    const columns = boardColumns(STATUSES, { counts, open: {} });
    expect(columns.find((column) => column.status.id === 'open-a')?.count).toEqual({ count: 1000, capped: true });
    expect(columns.find((column) => column.status.id === 'closed')?.count).toBeUndefined();
    expect(columns.find((column) => column.status.id === 'new')?.count).toBeUndefined();
  });

  // ADR-0064 §3: an archived status is always counted, so its count is fresh even while its column is collapsed.
  it('carries the count of a collapsed archived column, which the board always counts', () => {
    const counts = { 'solved-old': { statusId: 'solved-old', count: 1000, capped: true }, 'open-old': { statusId: 'open-old', count: 2, capped: false } };
    const columns = boardColumns(STATUSES, { counts, open: { 'open-old': false } });
    expect(columns.find((column) => column.status.id === 'solved-old')).toMatchObject({ collapsed: true, count: { count: 1000, capped: true } });
    expect(columns.find((column) => column.status.id === 'open-old')).toMatchObject({ collapsed: true, count: { count: 2, capped: false } });
  });

  it('drops the count kept from an earlier opening once an active column is collapsed again, since it is no longer counted', () => {
    const counts = { 'open-a': { statusId: 'open-a', count: 4, capped: false }, solved: { statusId: 'solved', count: 9, capped: false } };
    const columns = boardColumns(STATUSES, { counts, open: { 'open-a': false, solved: false } });
    expect(columns.find((column) => column.status.id === 'open-a')).toMatchObject({ collapsed: true, count: undefined });
    expect(columns.find((column) => column.status.id === 'solved')).toMatchObject({ collapsed: true, count: undefined });
  });
});

// ADR-0064 §3: a collapsed column is not counted until it is opened; the archived ones are counted to know whether they have a column.
describe('the statuses the board counts', () => {
  it('are the open columns and every archived status, never a collapsed active one', () => {
    expect(countedStatusIds(STATUSES, { open: {} })).toEqual(['new', 'open-a', 'open-b', 'open-old', 'wait', 'hold', 'solved-old']);
    expect(countedStatusIds(STATUSES, { open: { closed: true, 'open-b': false } })).toEqual(['new', 'open-a', 'open-old', 'wait', 'hold', 'solved-old', 'closed']);
  });

  it('are only those of the categories the filter asks for', () => {
    expect(countedStatusIds(STATUSES, { categories: ['SOLVED'], open: {} })).toEqual(['solved-old']);
    expect(countedStatusIds(STATUSES, { categories: ['WAITING_CUSTOMER', 'SOLVED'], open: {} })).toEqual(['wait', 'solved-old']);
  });

  it('are those of every category when the category filter is empty, as when there is none', () => {
    expect(countedStatusIds(STATUSES, { categories: [], open: {} })).toEqual(['new', 'open-a', 'open-b', 'open-old', 'wait', 'hold', 'solved-old']);
  });
});

describe('the requests of the board', () => {
  it('asks for the page of a column with the view, the filters and the sort of the table, plus its status', () => {
    const filters = { ...DEFAULT_FILTERS, sort: 'newest' as const, priorities: ['URGENT' as const] };
    expect(columnParams('assigned', filters, 'p1', 'open-a')).toEqual({ productId: 'p1', sort: 'newest', limit: 30, assignee: ['me'], priority: ['URGENT'], statusId: 'open-a' });
    expect(columnParams('inbox', DEFAULT_FILTERS, 'p1', 'open-a', 'c2')).toMatchObject({ statusId: 'open-a', cursor: 'c2' });
    expect(columnParams('inbox', DEFAULT_FILTERS, 'p1', 'open-a', undefined, 60)).toMatchObject({ statusId: 'open-a', limit: 60 });
  });

  it('asks for the counts with the same filters, without sort, limit or cursor, and the statuses comma-joined', () => {
    const filters = { ...DEFAULT_FILTERS, statuses: ['OPEN' as const, 'ON_HOLD' as const], breached: true as const };
    expect(countParams('unassigned', filters, 'p1', ['open-a', 'open-b'])).toEqual({ productId: 'p1', statusCategory: ['OPEN', 'ON_HOLD'], assignee: ['unassigned'], breached: 'true', statusIds: 'open-a,open-b' });
  });
});
