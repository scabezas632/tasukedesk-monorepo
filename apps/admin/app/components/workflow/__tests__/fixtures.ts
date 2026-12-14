import { vi } from 'vitest';
import type { Status, Team, WorkflowVersion } from '@tasuke/sdk';
import { createLookup } from '../../../utils/directory';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { createWorkflowCanvasLayout } from '../../../composables/useWorkflowCanvasLayout';
import { createWorkflowStore } from '../../../utils/workflow-store';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
export const statuses: Status[] = [
  status('new', 'Nuevo', 'NEW'),
  status('prog', 'En progreso', 'OPEN', { syncRole: 'REOPEN' }),
  status('wait', 'Esperando cliente', 'WAITING_CUSTOMER'),
  status('done', 'Resuelto', 'SOLVED'),
  status('closed', 'Cerrado', 'CLOSED'),
  status('old', 'Antiguo', 'OPEN', { archived: true }),
];
export const teams: Team[] = [
  { id: 't1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [], productId: 'p' },
  { id: 't2', name: 'Infraestructura', level: 2, helpDesk: false, memberIds: [], productId: 'p' },
];
export const lookup = createLookup({ defaultNewStatusId: 'new', statuses, topics: [], teams, agents: [], companies: [] });

type Transition = WorkflowVersion['transitions'][number];
export const transition = (from: string, to: string, extra: Partial<Transition> = {}): Transition => ({
  fromStatusId: from,
  toStatusId: to,
  conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] },
  validators: [],
  ...extra,
});
export const SOLVED_CHECK = { validators: ['NO_OPEN_ESCALATIONS' as const] };
export const version = (number: number, transitions: Transition[]): WorkflowVersion => ({ id: `w${String(number)}`, productId: 'p', number, publishedAt: `2026-10-0${String(number)}T10:00:00.000Z`, transitions });

/** The flow every product starts with, reduced: a sound version 1. */
export const v1 = version(1, [
  transition('new', 'prog'),
  transition('prog', 'wait'),
  transition('wait', 'prog'),
  transition('prog', 'done', SOLVED_CHECK),
  transition('done', 'prog'),
  transition('done', 'closed'),
]);

export const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

/** A workflow store over a fake BFF that holds the published versions (newest first) and answers publishing as `behavior.publishing` says. */
export function makeStore(published: WorkflowVersion[] = [v1]) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const behavior = {
    publishing: (body: { basedOnVersion: number; transitions: WorkflowVersion['transitions'] }): unknown => {
      const next = version(body.basedOnVersion + 1, body.transitions);
      published.unshift(next);
      return { number: next.number };
    },
    /** ADR-0144 §5: the rules the draft would stop (none, by default). */
    checking: (): unknown => ({ items: [] }),
  };
  /** ADR-0142: what is left to pass to the current version (nothing, by default) and how the passes answer. */
  const migrations = {
    preview: (): unknown => ({ toVersion: published[0]?.number ?? 1, ticketCount: 0, statusesToMap: [], runningMigrationId: null, latestMigrationId: null }),
    pass: (id: string): unknown => ({ id, productId: 'p', toVersion: published[0]?.number ?? 1, state: 'RUNNING', ticketCount: 5, passedCount: 0, statusChangedCount: 0, refusedCount: 0, refused: [], requestedAt: '2026-12-11T10:00:00.000Z', finishedAt: null }),
    start: (): unknown => ({ id: 'm1' }),
  };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    if (url.endsWith('/ticket-migrations/preview')) return Promise.resolve().then(() => migrations.preview());
    if (url.endsWith('/ticket-migrations')) return Promise.resolve().then(() => migrations.start());
    const pass = /ticket-migrations\/([^/]+)$/.exec(url);
    if (pass?.[1] !== undefined) return Promise.resolve().then(() => migrations.pass(pass[1] as string));
    if (url.endsWith('/automation-check')) return Promise.resolve().then(() => behavior.checking());
    if (method === 'POST') return Promise.resolve().then(() => behavior.publishing(options?.body as never));
    const one = /workflow-versions\/(\d+)$/.exec(url);
    if (one?.[1] !== undefined) {
      const found = published.find((v) => v.number === Number(one[1]));
      return found === undefined ? Promise.reject(refusal(404, 'WORKFLOW_VERSION_NOT_FOUND')) : Promise.resolve(structuredClone(found));
    }
    return Promise.resolve({ items: published.map((v) => ({ id: v.id, productId: 'p', number: v.number, publishedAt: v.publishedAt, transitionCount: v.transitions.length })), nextCursor: null });
  });
  const store = createWorkflowStore({ api: api as never, productId: 'p' });
  return { store, calls, published, behavior, migrations };
}

type StoredEdge = { fromStatusId: string; toStatusId: string; shape: 'curved' | 'straight'; fromAnchor: string | null; toAnchor: string | null };
/** The canvas layout of the product over a fake BFF: what it holds (`nodes`, `edges`) and how it answers a save of a node or an arrow (`behavior.place`). */
export function makeLayout(nodes: Array<{ statusId: string; x: number; y: number }> = [], edges: StoredEdge[] = []) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const behavior = { place: (): Promise<unknown> => Promise.resolve(null), read: (): Promise<unknown> => Promise.resolve({ productId: 'p', nodes, edges }) };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    return method === 'PUT' ? behavior.place() : behavior.read();
  });
  const layout = createWorkflowCanvasLayout({ api: api as never, productId: 'p' });
  return { layout, calls, behavior };
}

/** What the canvas needs for the catalogue actions: the product, its default NEW status and a configuration submit that records each action and answers as `behavior.answer` says. */
export function catalogueProps() {
  const actions: ConfigAction[] = [];
  const behavior: { answer: (action: ConfigAction) => ConfigOutcome } = { answer: () => ({ ok: true }) };
  const submit = vi.fn((action: ConfigAction) => {
    actions.push(action);
    return Promise.resolve(behavior.answer(action));
  });
  return { props: { productId: 'p', defaultNewStatusId: 'new', submit }, actions, behavior };
}
