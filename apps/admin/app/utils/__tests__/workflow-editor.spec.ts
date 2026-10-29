import { describe, expect, it } from 'vitest';
import type { Status, Team, WorkflowVersion } from '@tasuke/sdk';
import { changesBetween, compareVersions, edgeOf, edgesOf, rebase, removeEdge, publishRequestOf, stepTargets, upsertEdge, validateDraft } from '../workflow-editor';
import type { Edge } from '../workflow-editor';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
const statuses: Status[] = [
  status('new', 'Nuevo', 'NEW'),
  status('prog', 'En progreso', 'OPEN', { syncRole: 'REOPEN' }),
  status('wait', 'Esperando cliente', 'WAITING_CUSTOMER'),
  status('hold', 'En revisión interna', 'ON_HOLD'),
  status('done', 'Resuelto', 'SOLVED'),
  status('closed', 'Cerrado', 'CLOSED'),
  status('old', 'Antiguo', 'OPEN', { archived: true }),
];
const team = (id: string): Team => ({ id, name: id, level: 1, helpDesk: id === 't1', memberIds: [], productId: 'p' });
const teams = [team('t1'), team('t2')];

const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => edgeOf({ fromStatusId: from, toStatusId: to, ...extra });
const solved = { validators: ['NO_OPEN_ESCALATIONS' as const] };
const good: Edge[] = [edge('new', 'prog'), edge('prog', 'wait'), edge('wait', 'prog'), edge('prog', 'done', solved), edge('done', 'prog'), edge('done', 'closed')];

describe('reading a version as edges', () => {
  it('keeps every condition and validator of an edge, with the team ids in a stable order and without repeats', () => {
    const version: Pick<WorkflowVersion, 'transitions'> = {
      transitions: [{ fromStatusId: 'prog', toStatusId: 'done', conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: ['t2', 't1', 't2'] }, validators: ['NO_OPEN_ESCALATIONS'] }],
    };
    expect(edgesOf(version)).toEqual([{ fromStatusId: 'prog', toStatusId: 'done', minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: ['t1', 't2'], validators: ['NO_OPEN_ESCALATIONS'] }]);
  });
});

describe('the request that publishes a draft', () => {
  it('is the complete graph and the version it was edited from, with nothing the API does not know', () => {
    const request = publishRequestOf(3, [edge('prog', 'done', { minimumRole: 'SUPERVISOR', teamIds: ['t1'], ...solved }), edge('new', 'prog')]);
    expect(request).toEqual({
      basedOnVersion: 3,
      transitions: [
        { fromStatusId: 'prog', toStatusId: 'done', conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: false, teamIds: ['t1'] }, validators: ['NO_OPEN_ESCALATIONS'] },
        { fromStatusId: 'new', toStatusId: 'prog', conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] },
      ],
    });
  });
});

describe('changing a draft', () => {
  it('adds an edge, replaces the one that joins the same two statuses and removes by its two ends, never touching the input', () => {
    const start: readonly Edge[] = [edge('new', 'prog')];
    const added = upsertEdge(start, edge('prog', 'wait'));
    expect(added.map((e) => `${e.fromStatusId}>${e.toStatusId}`)).toEqual(['new>prog', 'prog>wait']);
    const replaced = upsertEdge(added, edge('new', 'prog', { assigneeOnly: true }));
    expect(replaced).toHaveLength(2);
    expect(replaced[0]?.assigneeOnly).toBe(true);
    expect(removeEdge(replaced, 'new', 'prog').map((e) => e.toStatusId)).toEqual(['wait']);
    expect(start).toEqual([edge('new', 'prog')]);
  });
});

describe('the statuses a new step can lead to', () => {
  it('offers every active status but the origin and those it already leads to, in the order of the statuses', () => {
    const draft = [edge('prog', 'wait'), edge('prog', 'done', solved), edge('new', 'closed')];
    expect(stepTargets(draft, statuses, 'prog').map((status) => status.id)).toEqual(['new', 'hold', 'closed']);
  });
});

describe('what a draft changes', () => {
  it('names the edges added, removed and changed, and what changed in the last ones', () => {
    const base = [edge('new', 'prog'), edge('prog', 'wait'), edge('prog', 'done', solved)];
    const draft = [edge('new', 'prog'), edge('prog', 'wait', { minimumRole: 'SUPERVISOR', teamIds: ['t1'] }), edge('prog', 'done', solved), edge('wait', 'prog')];
    expect(changesBetween(base, draft)).toEqual([
      { kind: 'changed', fromStatusId: 'prog', toStatusId: 'wait', fields: ['role', 'teams'] },
      { kind: 'added', fromStatusId: 'wait', toStatusId: 'prog' },
    ]);
    expect(changesBetween(base, base)).toEqual([]);
    expect(changesBetween(base, [edge('new', 'prog')]).map((c) => c.kind)).toEqual(['removed', 'removed']);
  });
});

describe('what the API would refuse in a draft, said before publishing', () => {
  const issues = (edges: readonly Edge[]) => validateDraft(edges, { statuses, teams });

  it('finds nothing in a sound graph', () => {
    expect(issues(good)).toEqual([]);
  });

  it('refuses a way into a SOLVED status without the open-escalations validator, naming the edge', () => {
    expect(issues([...good.filter((e) => e.toStatusId !== 'done'), edge('prog', 'done')])).toEqual([{ code: 'SOLVED_NEEDS_VALIDATOR', fromStatusId: 'prog', toStatusId: 'done' }]);
  });

  it('refuses a graph that never mentions the status that holds the REOPEN role', () => {
    expect(issues([edge('new', 'wait'), edge('wait', 'hold')])).toEqual([{ code: 'REOPEN_NOT_REFERENCED', statusId: 'prog' }]);
  });

  it('accepts the REOPEN status as the origin or as the target of any edge', () => {
    expect(issues([edge('prog', 'wait')])).toEqual([]);
    expect(issues([edge('wait', 'prog')])).toEqual([]);
  });

  it('refuses an edge that touches an archived status or one the product does not have, once per edge and status', () => {
    expect(issues([...good, edge('old', 'prog'), edge('prog', 'ghost')])).toEqual([
      { code: 'STATUS_NOT_AVAILABLE', fromStatusId: 'old', toStatusId: 'prog', statusId: 'old' },
      { code: 'STATUS_NOT_AVAILABLE', fromStatusId: 'prog', toStatusId: 'ghost', statusId: 'ghost' },
    ]);
  });

  it('does not ask for the validator of an edge into a status it already refuses', () => {
    expect(issues([...good, edge('prog', 'ghost')]).map((i) => i.code)).toEqual(['STATUS_NOT_AVAILABLE']);
  });

  it('refuses a team that is not of this product', () => {
    expect(issues([...good, edge('wait', 'closed', { teamIds: ['t1', 'elsewhere'] })])).toEqual([{ code: 'TEAM_NOT_AVAILABLE', fromStatusId: 'wait', toStatusId: 'closed', teamId: 'elsewhere' }]);
  });

  it('refuses an empty graph', () => {
    expect(issues([])).toEqual([{ code: 'EMPTY' }]);
  });

  it('refuses more edges than the wire carries, and more teams in one edge than it carries', () => {
    const tooMany = Array.from({ length: 1001 }, (_, index) => edge(`s${String(index)}`, 'prog'));
    expect(issues(tooMany)).toContainEqual({ code: 'TOO_MANY_EDGES' });
    const teamIds = Array.from({ length: 101 }, (_, index) => `t${String(index)}`);
    expect(issues([...good, edge('wait', 'closed', { teamIds })])).toContainEqual({ code: 'TOO_MANY_TEAMS', fromStatusId: 'wait', toStatusId: 'closed' });
  });
});

describe('comparing two versions on the same grid', () => {
  const left = [edge('prog', 'wait'), edge('new', 'prog'), edge('prog', 'done', solved), edge('done', 'closed')];
  const right = [edge('new', 'prog'), edge('prog', 'wait', { assigneeOnly: true }), edge('prog', 'done', solved), edge('wait', 'prog')];

  it('lists every edge of either version once, in the order of the statuses (category, then name), so the rows keep their place from one version to the next', () => {
    const rows = compareVersions(left, right, statuses);
    expect(rows.map((row) => `${row.fromStatusId}>${row.toStatusId}`)).toEqual(['new>prog', 'prog>wait', 'prog>done', 'wait>prog', 'done>closed']);
  });

  it('says what happened to each row: the same, changed (and what), only in the left (removed) or only in the right (added)', () => {
    const kinds = Object.fromEntries(compareVersions(left, right, statuses).map((row) => [`${row.fromStatusId}>${row.toStatusId}`, row.kind]));
    expect(kinds).toEqual({ 'new>prog': 'same', 'prog>done': 'same', 'prog>wait': 'changed', 'wait>prog': 'added', 'done>closed': 'removed' });
    expect(compareVersions(left, right, statuses).find((row) => row.kind === 'changed')?.fields).toEqual(['assignee']);
  });

  it('puts the same edge in the same row whichever way the versions are compared, and an absent side stays empty', () => {
    const forward = compareVersions(left, right, statuses);
    const backward = compareVersions(right, left, statuses);
    expect(backward.map((row) => row.fromStatusId + row.toStatusId)).toEqual(forward.map((row) => row.fromStatusId + row.toStatusId));
    expect(forward.find((row) => row.kind === 'added')?.left).toBeUndefined();
    expect(forward.find((row) => row.kind === 'added')?.right).toBeDefined();
  });

  it('sorts a status the catalog does not know after those it knows, instead of dropping the row', () => {
    const rows = compareVersions([edge('ghost', 'prog')], [edge('new', 'prog')], statuses);
    expect(rows.map((row) => row.fromStatusId)).toEqual(['new', 'ghost']);
  });
});

describe('rebasing a draft onto the version another administrator published', () => {
  const base = [edge('new', 'prog'), edge('prog', 'wait'), edge('prog', 'done', solved)];

  it('carries my changes over what they published, and keeps what they added', () => {
    const mine = [...base, edge('wait', 'prog')]; // I added wait>prog
    const theirs = [...base, edge('done', 'closed')]; // they added done>closed
    const result = rebase(base, mine, theirs);
    expect(result.edges.map((e) => `${e.fromStatusId}>${e.toStatusId}`).sort()).toEqual(['done>closed', 'new>prog', 'prog>done', 'prog>wait', 'wait>prog']);
    expect(result.carried).toBe(1);
    expect(result.conflicts).toEqual([]);
  });

  it('carries a removal and a change of mine, and honors a removal of theirs', () => {
    const mine = [edge('new', 'prog'), edge('prog', 'done', solved), edge('prog', 'wait', { assigneeOnly: true })]; // changed prog>wait
    const theirs = [edge('prog', 'wait'), edge('prog', 'done', solved)]; // they removed new>prog
    const result = rebase(base, mine, theirs);
    expect(result.edges.map((e) => `${e.fromStatusId}>${e.toStatusId}`).sort()).toEqual(['prog>done', 'prog>wait']);
    expect(result.edges.find((e) => e.toStatusId === 'wait')?.assigneeOnly).toBe(true);
    expect(result.conflicts).toEqual([]);
  });

  it('does not count a change both of us made the same way, and keeps their edge', () => {
    const added = edge('wait', 'prog');
    const result = rebase(base, [...base, added], [...base, added]);
    expect(result.carried).toBe(0);
    expect(result.conflicts).toEqual([]);
    expect(result.edges).toHaveLength(4);
  });

  it('keeps THEIR edge when we both changed the same one differently, and lists it, so nothing they published is lost silently', () => {
    const mine = [edge('new', 'prog'), edge('prog', 'wait', { assigneeOnly: true }), edge('prog', 'done', solved)];
    const theirs = [edge('new', 'prog'), edge('prog', 'wait', { minimumRole: 'SUPERVISOR' }), edge('prog', 'done', solved)];
    const result = rebase(base, mine, theirs);
    expect(result.edges.find((e) => e.toStatusId === 'wait')).toEqual(edge('prog', 'wait', { minimumRole: 'SUPERVISOR' }));
    expect(result.conflicts).toEqual([{ fromStatusId: 'prog', toStatusId: 'wait', mine: edge('prog', 'wait', { assigneeOnly: true }), theirs: edge('prog', 'wait', { minimumRole: 'SUPERVISOR' }) }]);
    expect(result.carried).toBe(0);
  });

  it('lists a conflict where I changed an edge and they removed it, and where I removed one they changed', () => {
    const changedByMe = [edge('new', 'prog'), edge('prog', 'wait', { assigneeOnly: true }), edge('prog', 'done', solved)];
    const removedByThem = [edge('new', 'prog'), edge('prog', 'done', solved)];
    const first = rebase(base, changedByMe, removedByThem);
    expect(first.edges.map((e) => e.toStatusId)).toEqual(['prog', 'done']);
    expect(first.conflicts).toEqual([{ fromStatusId: 'prog', toStatusId: 'wait', mine: changedByMe[1], theirs: undefined }]);

    const removedByMe = [edge('new', 'prog'), edge('prog', 'done', solved)];
    const changedByThem = [edge('new', 'prog'), edge('prog', 'wait', { minimumRole: 'SUPERVISOR' }), edge('prog', 'done', solved)];
    const second = rebase(base, removedByMe, changedByThem);
    expect(second.edges.find((e) => e.toStatusId === 'wait')?.minimumRole).toBe('SUPERVISOR');
    expect(second.conflicts).toEqual([{ fromStatusId: 'prog', toStatusId: 'wait', mine: undefined, theirs: edge('prog', 'wait', { minimumRole: 'SUPERVISOR' }) }]);
  });
});
