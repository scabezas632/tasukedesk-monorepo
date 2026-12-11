import { reactive } from 'vue';
import type { TicketMigration, TicketMigrationPreview, WorkflowVersion } from '@tasuke/sdk';
import { problemCode } from './problem';
import type { StartMigrationRequest } from './ticket-migration-view';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;

export interface TicketMigrationDeps {
  readonly api: Api;
  readonly productId: string;
  /** Reads one version of the workflow (the dialog needs the steps of the current one). */
  readonly readVersion: (number: number) => Promise<WorkflowVersion>;
  /** Reads the list of versions again, for when the API says the version the pass was asked for is no longer the current one. */
  readonly refreshVersions: () => Promise<void>;
  /** How often a running pass is read again. */
  readonly intervalMs?: number;
}

export interface TicketMigrationState {
  /** What is left to pass to the current version; `undefined` until it is read, and when it cannot be (only a product administrator may). */
  preview: TicketMigrationPreview | undefined;
  /** The pass in progress, or the last one when none runs. */
  pass: TicketMigration | undefined;
  /** Whether the dialog that asks for the destinations is open, and the current version it works on. */
  open: boolean;
  version: WorkflowVersion | undefined;
  starting: boolean;
  /** The code of the last refusal of starting the pass, until the dialog is closed. */
  error: string | undefined;
}

const INTERVAL = 3000;

/**
 * ADR-0142 section 9: the pass of the tickets to the current workflow version on the workflow screen. It reads what is left to pass and offers it after publishing or from the versions list, starts the
 * pass with the destinations the administrator chose, and while a pass runs it reads it again every few seconds until it ends. Nothing here decides a rule: the API answers, and its code is what is
 * kept. `stop` ends the polling (the screen leaves).
 */
export function createTicketMigrationStore({ api, productId, readVersion, refreshVersions, intervalMs = INTERVAL }: TicketMigrationDeps) {
  const state = reactive<TicketMigrationState>({ preview: undefined, pass: undefined, open: false, version: undefined, starting: false, error: undefined });
  const base = `/api/products/${encodeURIComponent(productId)}/ticket-migrations`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped by `stop`, so a read that was on its way when the screen left does not schedule another one. */
  let generation = 0;

  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  function schedule(): void {
    clear();
    const asked = generation;
    timer = setTimeout(() => {
      timer = undefined;
      void tick(asked);
    }, intervalMs);
  }

  /** Reads the pass again; once it is not running any more the preview is read again, as what is left changed. */
  async function tick(asked: number): Promise<void> {
    const id = state.pass?.id;
    if (id === undefined) return;
    try {
      const read = await api<TicketMigration>(`${base}/${encodeURIComponent(id)}`);
      if (asked !== generation) return;
      state.pass = read;
      if (read.state === 'RUNNING') return schedule();
    } catch {
      if (asked === generation) schedule(); // a failed read is tried again
      return;
    }
    await refresh();
  }

  /** The pass the preview points to: the running one, else the last. */
  async function readPass(preview: TicketMigrationPreview, asked: number): Promise<void> {
    const id = preview.runningMigrationId ?? preview.latestMigrationId;
    if (id === null) {
      state.pass = undefined;
      return;
    }
    try {
      const read = await api<TicketMigration>(`${base}/${encodeURIComponent(id)}`);
      if (asked !== generation) return;
      state.pass = read;
      if (read.state === 'RUNNING') schedule();
    } catch {
      // The result is not shown; the versions list is still right.
    }
  }

  async function refresh(): Promise<void> {
    const asked = generation;
    clear();
    try {
      const preview = await api<TicketMigrationPreview>(`${base}/preview`);
      if (asked !== generation) return;
      state.preview = preview;
      await readPass(preview, asked);
    } catch {
      // Only a product administrator reads it: for anyone else the screen simply offers nothing.
    }
  }

  async function open(): Promise<void> {
    const toVersion = state.preview?.toVersion;
    if (toVersion === undefined) return;
    try {
      state.version = await readVersion(toVersion);
    } catch {
      return; // without the steps of the current version there are no destinations to offer
    }
    state.error = undefined;
    state.open = true;
  }

  /** After publishing: the dialog opens when tickets remain on older versions and no pass runs. */
  async function offer(): Promise<void> {
    await refresh();
    const { preview } = state;
    if (preview !== undefined && preview.ticketCount > 0 && preview.runningMigrationId === null) await open();
  }

  function dismiss(): void {
    state.open = false;
    state.error = undefined;
  }

  async function start(request: StartMigrationRequest): Promise<void> {
    if (state.starting) return;
    state.starting = true;
    state.error = undefined;
    try {
      await api<{ id: string }>(base, { method: 'POST', body: request });
      state.open = false;
      await refresh();
    } catch (error) {
      const code = problemCode(error);
      if (code === 'CONCURRENT_MODIFICATION') {
        // Someone published meanwhile: the dialog goes on with the new current version.
        await refreshVersions().catch(() => undefined);
        await refresh();
        if (state.preview !== undefined) state.version = await readVersion(state.preview.toVersion).catch(() => state.version);
      } else if (code === 'TICKET_MIGRATION_IN_PROGRESS') {
        await refresh();
      }
      state.error = code;
    } finally {
      state.starting = false;
    }
  }

  function stop(): void {
    generation += 1;
    clear();
  }

  return { state, refresh, offer, open, dismiss, start, stop };
}

export type TicketMigrationStore = ReturnType<typeof createTicketMigrationStore>;
