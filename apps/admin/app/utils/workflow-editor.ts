import type { PublishWorkflowVersionRequest, Status, Team, WorkflowVersion } from '@tasuke/sdk';
import { CATEGORY_ORDER } from './product-config';

/**
 * The editing of a workflow version as plain data: a graph of edges between the statuses of a product, one edge per ordered pair. A published version is immutable (ADR-0027), so editing is
 * always "the next version, from the one I read": the draft, the version it was based on, and what the API says when someone else got there first. The rules that `validateDraft` mirrors are the
 * API's (`Workflow.publish`); they are shown before publishing so the administrator does not have to find them out by being refused, but the API stays the authority and is asked anyway.
 */
export const ROLES = ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const;
export type Role = (typeof ROLES)[number];
export const NO_OPEN_ESCALATIONS = 'NO_OPEN_ESCALATIONS';
export type Validator = typeof NO_OPEN_ESCALATIONS;

/** Bounds of the wire (`PublishWorkflowVersionRequest`), not of the domain. */
export const MAX_EDGES = 1000;
export const MAX_TEAMS_PER_EDGE = 100;

export interface Edge {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  /** At least this role; `null` for any agent who can work the ticket. */
  readonly minimumRole: Role | null;
  readonly assigneeOnly: boolean;
  /** Members of any of these teams; empty for any team. Sorted, so two edges that say the same compare equal. */
  readonly teamIds: readonly string[];
  readonly validators: readonly Validator[];
}

export const edgeKey = (fromStatusId: string, toStatusId: string): string => `${fromStatusId}>${toStatusId}`;
const keyOf = (edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>): string => edgeKey(edge.fromStatusId, edge.toStatusId);

/** An edge with its defaults ("no restriction", "no validator") and its lists in a stable order without repeats. */
export function edgeOf(input: Pick<Edge, 'fromStatusId' | 'toStatusId'> & Partial<Edge>): Edge {
  return {
    fromStatusId: input.fromStatusId,
    toStatusId: input.toStatusId,
    minimumRole: input.minimumRole ?? null,
    assigneeOnly: input.assigneeOnly ?? false,
    teamIds: [...new Set(input.teamIds ?? [])].sort(),
    validators: [...new Set(input.validators ?? [])].sort(),
  };
}

export const edgesOf = (version: Pick<WorkflowVersion, 'transitions'>): Edge[] =>
  version.transitions.map((transition) =>
    edgeOf({
      fromStatusId: transition.fromStatusId,
      toStatusId: transition.toStatusId,
      minimumRole: transition.conditions.minimumRole,
      assigneeOnly: transition.conditions.assigneeOnly,
      teamIds: transition.conditions.teamIds,
      validators: transition.validators,
    }),
  );

/** The request that publishes a draft: the COMPLETE graph and the version it was edited from (the API numbers the new one). */
export const publishRequestOf = (basedOnVersion: number, edges: readonly Edge[]): PublishWorkflowVersionRequest => ({ basedOnVersion, transitions: transitionsOf(edges) });

/** The complete graph of a draft, as the API takes it. */
export const transitionsOf = (edges: readonly Edge[]): PublishWorkflowVersionRequest['transitions'] =>
  edges.map((edge) => ({
    fromStatusId: edge.fromStatusId,
    toStatusId: edge.toStatusId,
    conditions: { minimumRole: edge.minimumRole, assigneeOnly: edge.assigneeOnly, teamIds: [...edge.teamIds] },
    validators: [...edge.validators],
  }));

/** Adds the edge, or replaces the one that joins the same two statuses. Returns a new list. */
export function upsertEdge(edges: readonly Edge[], edge: Edge): Edge[] {
  const key = keyOf(edge);
  return edges.some((existing) => keyOf(existing) === key) ? edges.map((existing) => (keyOf(existing) === key ? edge : existing)) : [...edges, edge];
}

export const removeEdge = (edges: readonly Edge[], fromStatusId: string, toStatusId: string): Edge[] => edges.filter((edge) => keyOf(edge) !== edgeKey(fromStatusId, toStatusId));

export type EdgeField = 'role' | 'assignee' | 'teams' | 'validators';

/** What differs between two edges with the same ends, by the word the screen uses for it. */
export function fieldsChanged(before: Edge, after: Edge): EdgeField[] {
  const fields: EdgeField[] = [];
  if (before.minimumRole !== after.minimumRole) fields.push('role');
  if (before.assigneeOnly !== after.assigneeOnly) fields.push('assignee');
  if (before.teamIds.join() !== after.teamIds.join()) fields.push('teams');
  if (before.validators.join() !== after.validators.join()) fields.push('validators');
  return fields;
}

const sameEdge = (a: Edge | undefined, b: Edge | undefined): boolean => (a === undefined || b === undefined ? a === b : fieldsChanged(a, b).length === 0);
const byKey = (edges: readonly Edge[]): Map<string, Edge> => new Map(edges.map((edge) => [keyOf(edge), edge]));

export type Change =
  | { readonly kind: 'added' | 'removed'; readonly fromStatusId: string; readonly toStatusId: string }
  | { readonly kind: 'changed'; readonly fromStatusId: string; readonly toStatusId: string; readonly fields: readonly EdgeField[] };

/** What publishing the draft would change in the version it was based on: edges of the base first (removed or changed), then the new ones. */
export function changesBetween(base: readonly Edge[], draft: readonly Edge[]): Change[] {
  const inDraft = byKey(draft);
  const inBase = byKey(base);
  const changes: Change[] = [];
  for (const before of base) {
    const after = inDraft.get(keyOf(before));
    if (after === undefined) changes.push({ kind: 'removed', fromStatusId: before.fromStatusId, toStatusId: before.toStatusId });
    else if (!sameEdge(before, after)) changes.push({ kind: 'changed', fromStatusId: before.fromStatusId, toStatusId: before.toStatusId, fields: fieldsChanged(before, after) });
  }
  for (const after of draft) if (!inBase.has(keyOf(after))) changes.push({ kind: 'added', fromStatusId: after.fromStatusId, toStatusId: after.toStatusId });
  return changes;
}

/** The place of a status on every grid of the screen: its category in the order a ticket travels, then active before archived, then by name. A status nobody knows goes last, by id. */
export function statusRank(statuses: readonly Status[]): (statusId: string) => readonly [number, number, string, string] {
  const known = new Map(statuses.map((status) => [status.id, status]));
  return (statusId) => {
    const status = known.get(statusId);
    if (status === undefined) return [CATEGORY_ORDER.length, 0, '', statusId];
    return [CATEGORY_ORDER.indexOf(status.category), status.archived ? 1 : 0, status.name, status.id];
  };
}

function compareRanks(a: readonly [number, number, string, string], b: readonly [number, number, string, string]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]);
}

/** The statuses a new step from `fromStatusId` can lead to: every active status but the origin and those it already has a step to, in the order of the grids (`statusRank`). */
export function stepTargets(edges: readonly Edge[], statuses: readonly Status[], fromStatusId: string): Status[] {
  const taken = new Set(edges.filter((edge) => edge.fromStatusId === fromStatusId).map((edge) => edge.toStatusId));
  const rank = statusRank(statuses);
  return statuses.filter((status) => !status.archived && status.id !== fromStatusId && !taken.has(status.id)).sort((a, b) => compareRanks(rank(a.id), rank(b.id)));
}

export interface CompareRow {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  /** `same`: in both and equal; `changed`: in both and different (`fields` says what); `removed`: only in the left one; `added`: only in the right one. */
  readonly kind: 'same' | 'changed' | 'added' | 'removed';
  readonly fields: readonly EdgeField[];
  readonly left: Edge | undefined;
  readonly right: Edge | undefined;
}

/**
 * Two versions on one grid (the registered comparison): a row for every edge that either has, always in the order of the statuses, so an edge keeps its row from one version to the next
 * and only what changed moves. Comparing the other way round keeps the rows and swaps the sides.
 */
export function compareVersions(left: readonly Edge[], right: readonly Edge[], statuses: readonly Status[]): CompareRow[] {
  const a = byKey(left);
  const b = byKey(right);
  const rank = statusRank(statuses);
  const keys = [...new Set([...a.keys(), ...b.keys()])];
  const rows = keys.map((key): CompareRow => {
    const l = a.get(key);
    const r = b.get(key);
    const ends = (l ?? r) as Edge;
    const base = { fromStatusId: ends.fromStatusId, toStatusId: ends.toStatusId, left: l, right: r };
    if (l === undefined) return { ...base, kind: 'added', fields: [] };
    if (r === undefined) return { ...base, kind: 'removed', fields: [] };
    const fields = fieldsChanged(l, r);
    return { ...base, kind: fields.length === 0 ? 'same' : 'changed', fields };
  });
  return rows.sort((x, y) => compareRanks(rank(x.fromStatusId), rank(y.fromStatusId)) || compareRanks(rank(x.toStatusId), rank(y.toStatusId)));
}

export type Issue =
  | { readonly code: 'EMPTY' | 'TOO_MANY_EDGES' }
  | { readonly code: 'SOLVED_NEEDS_VALIDATOR'; readonly fromStatusId: string; readonly toStatusId: string }
  | { readonly code: 'REOPEN_NOT_REFERENCED'; readonly statusId: string }
  | { readonly code: 'STATUS_NOT_AVAILABLE'; readonly fromStatusId: string; readonly toStatusId: string; readonly statusId: string }
  | { readonly code: 'TEAM_NOT_AVAILABLE'; readonly fromStatusId: string; readonly toStatusId: string; readonly teamId: string }
  | { readonly code: 'TOO_MANY_TEAMS'; readonly fromStatusId: string; readonly toStatusId: string };

/**
 * What the API would refuse in this draft, so it is said before publishing: a graph of at least one edge, edges only between active statuses of the product, every way into a SOLVED status
 * with the open-escalations validator (golden rule 6), the status that holds the REOPEN role on some edge (ADR-0035) and only teams of this product in the conditions. The order is the
 * graph's, edge by edge.
 */
export function validateDraft(edges: readonly Edge[], context: { readonly statuses: readonly Status[]; readonly teams: readonly Team[] }): Issue[] {
  const issues: Issue[] = [];
  if (edges.length === 0) issues.push({ code: 'EMPTY' });
  if (edges.length > MAX_EDGES) issues.push({ code: 'TOO_MANY_EDGES' });
  const known = new Map(context.statuses.map((status) => [status.id, status]));
  const teamIds = new Set(context.teams.map((team) => team.id));
  const available = (statusId: string): Status | undefined => {
    const status = known.get(statusId);
    return status === undefined || status.archived ? undefined : status;
  };
  for (const edge of edges) {
    const { fromStatusId, toStatusId } = edge;
    const from = available(fromStatusId);
    const to = available(toStatusId);
    if (from === undefined) issues.push({ code: 'STATUS_NOT_AVAILABLE', fromStatusId, toStatusId, statusId: fromStatusId });
    if (to === undefined) issues.push({ code: 'STATUS_NOT_AVAILABLE', fromStatusId, toStatusId, statusId: toStatusId });
    if (from !== undefined && to !== undefined && to.category === 'SOLVED' && !edge.validators.includes(NO_OPEN_ESCALATIONS)) issues.push({ code: 'SOLVED_NEEDS_VALIDATOR', fromStatusId, toStatusId });
    if (edge.teamIds.length > MAX_TEAMS_PER_EDGE) issues.push({ code: 'TOO_MANY_TEAMS', fromStatusId, toStatusId });
    for (const teamId of edge.teamIds) if (!teamIds.has(teamId)) issues.push({ code: 'TEAM_NOT_AVAILABLE', fromStatusId, toStatusId, teamId });
  }
  const reopen = context.statuses.find((status) => status.syncRole === 'REOPEN' && !status.archived);
  if (edges.length > 0 && reopen !== undefined && !edges.some((edge) => edge.fromStatusId === reopen.id || edge.toStatusId === reopen.id)) issues.push({ code: 'REOPEN_NOT_REFERENCED', statusId: reopen.id });
  return issues;
}

export interface RebaseConflict {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly mine: Edge | undefined;
  readonly theirs: Edge | undefined;
}

export interface Rebased {
  readonly edges: Edge[];
  /** My changes that were applied on top of what they published (those they also made the same way are not counted). */
  readonly carried: number;
  /** Edges both of us changed, differently: THEIR edge is kept, so nothing another administrator published is lost silently, and mine is listed to be redone by hand. */
  readonly conflicts: RebaseConflict[];
}

/**
 * Moves my draft onto the version published by someone else, edge by edge against the version both started from. What I did not touch is theirs; what they did not touch is mine; what we both
 * changed the same way is that; what we changed differently is theirs, listed as a conflict.
 */
export function rebase(base: readonly Edge[], mine: readonly Edge[], theirs: readonly Edge[]): Rebased {
  const b = byKey(base);
  const m = byKey(mine);
  const t = byKey(theirs);
  const edges: Edge[] = [];
  const conflicts: RebaseConflict[] = [];
  let carried = 0;
  for (const key of new Set([...t.keys(), ...m.keys(), ...b.keys()])) {
    const [baseEdge, myEdge, theirEdge] = [b.get(key), m.get(key), t.get(key)];
    let result: Edge | undefined;
    if (sameEdge(myEdge, baseEdge)) result = theirEdge;
    else if (sameEdge(theirEdge, baseEdge) || sameEdge(theirEdge, myEdge)) {
      result = myEdge;
      if (!sameEdge(theirEdge, myEdge)) carried += 1;
    } else {
      result = theirEdge;
      const ends = (myEdge ?? theirEdge ?? baseEdge) as Edge;
      conflicts.push({ fromStatusId: ends.fromStatusId, toStatusId: ends.toStatusId, mine: myEdge, theirs: theirEdge });
    }
    if (result !== undefined) edges.push(result);
  }
  return { edges, carried, conflicts };
}
