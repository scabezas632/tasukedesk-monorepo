import { reactive } from 'vue';
import type { WorkflowCanvas } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import type { CanvasPoint } from '../utils/workflow-canvas';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;

export interface WorkflowCanvasLayoutState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: unknown;
  /** Where each placed status sits, by status id; a status without an entry is laid out automatically. */
  positions: Map<string, CanvasPoint>;
}

export type PlaceOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * Where the nodes of a product's workflow canvas sit (ADR-0093): a presentation datum of the product, shared by its administrators and separate from the workflow versions. It is read when the
 * canvas opens; a node is placed at once on the screen and saved on its own (one request per moved node, no publishing). When the API refuses the save, the node goes back where it was, unless
 * it was moved again meanwhile (the later move is the one that counts). It imports nothing from Nuxt, so a component using it mounts in a plain test.
 */
export function createWorkflowCanvasLayout({ api, productId }: { readonly api: Api; readonly productId: string }) {
  const state = reactive<WorkflowCanvasLayoutState>({ status: 'idle', error: undefined, positions: new Map() });
  const base = `/api/products/${encodeURIComponent(productId)}/workflow-canvas`;
  const latest = new Map<string, number>();
  let writes = 0;

  async function load(): Promise<void> {
    state.status = 'loading';
    state.error = undefined;
    try {
      const canvas = await api<WorkflowCanvas>(base);
      state.positions = new Map(canvas.nodes.map((node) => [node.statusId, { x: node.x, y: node.y }]));
      state.status = 'ready';
    } catch (error) {
      state.error = error;
      state.status = 'error';
    }
  }

  async function place(statusId: string, point: CanvasPoint): Promise<PlaceOutcome> {
    const at = { x: Math.round(point.x), y: Math.round(point.y) };
    const before = state.positions.get(statusId);
    const write = ++writes;
    latest.set(statusId, write);
    state.positions.set(statusId, at);
    try {
      await api(`${base}/nodes/${encodeURIComponent(statusId)}`, { method: 'PUT', body: at });
      return { ok: true };
    } catch (error) {
      if (latest.get(statusId) === write) {
        if (before === undefined) state.positions.delete(statusId);
        else state.positions.set(statusId, before);
      }
      return { ok: false, code: problemCode(error) };
    }
  }

  return { state, load, place };
}

export type WorkflowCanvasLayoutStore = ReturnType<typeof createWorkflowCanvasLayout>;
