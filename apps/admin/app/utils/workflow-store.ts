import { computed, reactive } from 'vue';
import type { CheckWorkflowAutomationsRequest, WorkflowAutomationCheck, WorkflowVersion, WorkflowVersionList, WorkflowVersionSummary } from '@tasuke/sdk';
import { problemCode } from './problem';
import { createTicketMigrationStore } from './ticket-migration-store';
import { changesBetween, edgesOf, rebase, removeEdge, publishRequestOf, transitionsOf, upsertEdge } from './workflow-editor';
import type { Edge, RebaseConflict } from './workflow-editor';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;

export interface WorkflowDeps {
  readonly api: Api;
  readonly productId: string;
}

export interface WorkflowState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: unknown;
  /** The published versions, newest first, as many pages as were asked for. */
  versions: WorkflowVersionSummary[];
  nextCursor: string | null;
  loadingMore: boolean;
  loadMoreError: unknown;
  /** The newest published version: the one the product runs now. */
  currentNumber: number | undefined;
  /** The version the draft started from, and its edges. */
  basedOn: number | undefined;
  base: Edge[];
  draft: Edge[];
  /** Someone published while this draft was being edited: their version, to show next to the draft until the administrator decides. */
  conflict: { readonly theirs: WorkflowVersion } | undefined;
  /** What the last rebase did, until the draft is edited again. */
  rebased: { readonly carried: number; readonly conflicts: readonly RebaseConflict[] } | undefined;
  publishing: boolean;
  /** The code of the last publish the API refused, until the next edit. */
  failure: string | undefined;
}

export type PublishOutcome = { readonly ok: true; readonly number: number } | { readonly ok: false; readonly code: string };

/** ADR-0144 §5: the automation rules turned on that would stop changing the status with the draft, from some status at least; `ok: false` when that could not be checked. */
export type AutomationImpact = { readonly ok: true; readonly rules: WorkflowAutomationCheck['items'] } | { readonly ok: false };

const PAGE = 50;

/**
 * The workflow of one product on the editing screen: its published versions, the draft of the next one and everything that can happen when publishing it. A version is immutable, so the
 * draft is always "the version I read, plus my edits"; publishing sends the complete graph and that version number, and when the API answers that someone else published first the store
 * reads their version and keeps both until the administrator rebases onto theirs or starts again from it. Nothing here decides a rule: the API answers, and its code is what is kept.
 */
export function createWorkflowStore({ api, productId }: WorkflowDeps) {
  const state = reactive<WorkflowState>({
    status: 'idle',
    error: undefined,
    versions: [],
    nextCursor: null,
    loadingMore: false,
    loadMoreError: undefined,
    currentNumber: undefined,
    basedOn: undefined,
    base: [],
    draft: [],
    conflict: undefined,
    rebased: undefined,
    publishing: false,
    failure: undefined,
  });
  const base = `/api/products/${encodeURIComponent(productId)}/workflow-versions`;
  const versions = new Map<number, Promise<WorkflowVersion>>();
  /** Bumped whenever the list of versions is replaced by a fresh first page, so a page asked for before that is dropped instead of appended to a list it no longer follows. */
  let listVersion = 0;
  const changes = computed(() => changesBetween(state.base, state.draft));

  function readVersion(number: number): Promise<WorkflowVersion> {
    let pending = versions.get(number);
    if (pending === undefined) {
      pending = api<WorkflowVersion>(`${base}/${String(number)}`);
      versions.set(number, pending);
      pending.catch(() => versions.delete(number)); // a failure is not kept
    }
    return pending;
  }

  async function readFirstPage(): Promise<WorkflowVersion> {
    const page = await api<WorkflowVersionList>(`${base}?limit=${String(PAGE)}`);
    const newest = page.items[0];
    if (newest === undefined) throw new Error('A product always has a workflow version');
    const version = await readVersion(newest.number);
    listVersion += 1;
    state.versions = page.items;
    state.nextCursor = page.nextCursor;
    state.currentNumber = newest.number;
    return version;
  }

  /** Reads the list of versions again and learns which one is current, leaving the draft as it is (the pass of tickets needs the current version, not the administrator's edits). */
  async function refreshVersions(): Promise<void> {
    await readFirstPage();
  }

  /** ADR-0142: the pass of the tickets to the current version, which reads the steps of the current version through this store. */
  const migration = createTicketMigrationStore({ api, productId, readVersion, refreshVersions });

  async function load(): Promise<void> {
    state.status = 'loading';
    state.error = undefined;
    try {
      const current = await readFirstPage();
      const edges = edgesOf(current);
      state.basedOn = current.number;
      state.base = edges;
      state.draft = [...edges];
      state.conflict = undefined;
      state.rebased = undefined;
      state.failure = undefined;
      state.status = 'ready';
    } catch (error) {
      state.error = error;
      state.status = 'error';
    }
  }

  async function loadMore(): Promise<void> {
    if (state.nextCursor === null || state.loadingMore) return;
    state.loadingMore = true;
    state.loadMoreError = undefined;
    const asked = listVersion;
    try {
      const page = await api<WorkflowVersionList>(`${base}?limit=${String(PAGE)}&cursor=${encodeURIComponent(state.nextCursor)}`);
      if (asked !== listVersion) return; // the list was replaced meanwhile (a publish): this page belongs to the old one
      const known = new Set(state.versions.map((version) => version.number));
      state.versions = [...state.versions, ...page.items.filter((version) => !known.has(version.number))];
      state.nextCursor = page.nextCursor;
    } catch (error) {
      if (asked === listVersion) state.loadMoreError = error;
    } finally {
      state.loadingMore = false;
    }
  }

  const edited = (): void => {
    state.failure = undefined;
    state.rebased = undefined;
  };

  /** It only asks: a check that fails is an answer, never a failure of the draft, because nothing here may block a publication. */
  async function checkAutomations(): Promise<AutomationImpact> {
    try {
      const { items } = await api<WorkflowAutomationCheck>(`${base}/automation-check`, { method: 'POST', body: { transitions: transitionsOf(state.draft) } satisfies CheckWorkflowAutomationsRequest });
      return { ok: true, rules: items };
    } catch {
      return { ok: false };
    }
  }

  async function publish(): Promise<PublishOutcome> {
    if (state.publishing) return { ok: false, code: 'BUSY' };
    if (state.basedOn === undefined) return { ok: false, code: 'UNKNOWN' };
    state.publishing = true;
    state.failure = undefined;
    const sent = [...state.draft];
    try {
      const { number } = await api<{ number: number }>(base, { method: 'POST', body: publishRequestOf(state.basedOn, sent) });
      state.basedOn = number;
      state.base = sent;
      state.currentNumber = number;
      state.rebased = undefined;
      try {
        const page = await api<WorkflowVersionList>(`${base}?limit=${String(PAGE)}`);
        listVersion += 1;
        state.versions = page.items;
        state.nextCursor = page.nextCursor;
      } catch {
        // The version is published; the list catches up with the next reading.
      }
      return { ok: true, number };
    } catch (error) {
      const code = problemCode(error);
      state.failure = code;
      if (code === 'CONCURRENT_MODIFICATION') {
        try {
          const theirs = await readFirstPage();
          state.conflict = { theirs };
        } catch {
          // Their version could not be read: the refusal is said as it is, and the administrator reloads.
        }
      }
      return { ok: false, code };
    } finally {
      state.publishing = false;
    }
  }

  /** Moves the draft onto the version someone else published: my changes over theirs, and the edges we both changed differently listed, theirs kept. */
  function rebaseOntoTheirs(): void {
    const theirs = state.conflict?.theirs;
    if (theirs === undefined) return;
    const theirEdges = edgesOf(theirs);
    const result = rebase(state.base, state.draft, theirEdges);
    state.draft = result.edges;
    state.base = theirEdges;
    state.basedOn = theirs.number;
    state.conflict = undefined;
    state.failure = undefined;
    state.rebased = { carried: result.carried, conflicts: result.conflicts };
  }

  /** Drops the draft and edits their version instead. */
  function startOverFromTheirs(): void {
    const theirs = state.conflict?.theirs;
    if (theirs === undefined) return;
    const edges = edgesOf(theirs);
    state.base = edges;
    state.draft = [...edges];
    state.basedOn = theirs.number;
    state.conflict = undefined;
    state.failure = undefined;
    state.rebased = undefined;
  }

  return {
    state,
    changes,
    load,
    loadMore,
    refreshVersions,
    migration,
    readVersion,
    checkAutomations,
    publish,
    rebaseOntoTheirs,
    startOverFromTheirs,
    setEdge(edge: Edge): void {
      state.draft = upsertEdge(state.draft, edge);
      edited();
    },
    dropEdge(fromStatusId: string, toStatusId: string): void {
      state.draft = removeEdge(state.draft, fromStatusId, toStatusId);
      edited();
    },
    /** Back to the version the draft started from. */
    reset(): void {
      state.draft = [...state.base];
      edited();
    },
  };
}

export type WorkflowStore = ReturnType<typeof createWorkflowStore>;
