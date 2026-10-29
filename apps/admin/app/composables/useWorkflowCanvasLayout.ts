import { reactive } from 'vue';
import type { WorkflowCanvas } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import type { CanvasEdgeStyle, CanvasPoint } from '../utils/workflow-canvas';
import { edgeKey } from '../utils/workflow-editor';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;

export interface WorkflowCanvasLayoutState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: unknown;
  /** Where each placed status sits, by status id; a status without an entry is laid out automatically. */
  positions: Map<string, CanvasPoint>;
  /** How each styled arrow is drawn, by `from>to` (ADR-0094); an arrow without an entry is curved with automatic ends. */
  styles: Map<string, CanvasEdgeStyle>;
}

export type PlaceOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * Where the nodes of a product's workflow canvas sit (ADR-0093) and how its arrows are drawn (ADR-0094): a presentation datum of the product, shared by its administrators and separate from
 * the workflow versions. It is read when the canvas opens; a node is placed, or an arrow styled, at once on the screen and saved on its own (one request per node or arrow, no publishing).
 * When the API refuses the save, the node or arrow goes back to how it was, unless it was changed again meanwhile (the later change is the one that counts). Reads are sequenced: an answer to
 * an older read is ignored, and a save started before the latest read that fails after it puts back what that read said, never over it. It imports nothing from Nuxt, so a component using it
 * mounts in a plain test.
 */
export function createWorkflowCanvasLayout({ api, productId }: { readonly api: Api; readonly productId: string }) {
  const state = reactive<WorkflowCanvasLayoutState>({ status: 'idle', error: undefined, positions: new Map(), styles: new Map() });
  const base = `/api/products/${encodeURIComponent(productId)}/workflow-canvas`;
  const latest = new Map<string, number>();
  let writes = 0;
  /** The number of the latest read, and what it answered: what a save from before it falls back to. */
  let generation = 0;
  let read = { positions: new Map<string, CanvasPoint>(), styles: new Map<string, CanvasEdgeStyle>() };

  async function load(): Promise<void> {
    const mine = ++generation;
    state.status = 'loading';
    state.error = undefined;
    try {
      const canvas = await api<WorkflowCanvas>(base);
      if (mine !== generation) return; // a newer read was asked meanwhile: its answer is the one that counts
      read = {
        positions: new Map(canvas.nodes.map((node) => [node.statusId, { x: node.x, y: node.y }])),
        // An API from before ADR-0094 answers no `edges`: every arrow is then drawn as it always was.
        styles: new Map((canvas.edges as WorkflowCanvas['edges'] | undefined ?? []).map((edge) => [edgeKey(edge.fromStatusId, edge.toStatusId), { shape: edge.shape, fromAnchor: edge.fromAnchor, toAnchor: edge.toAnchor }])),
      };
      state.positions = new Map(read.positions);
      state.styles = new Map(read.styles);
      state.status = 'ready';
    } catch (error) {
      if (mine !== generation) return;
      state.error = error;
      state.status = 'error';
    }
  }

  /** One kind of keyed datum of the layout: where it is shown now and what the latest read said. */
  interface Kind<V> {
    readonly name: string;
    shown(): Map<string, V>;
    read(): ReadonlyMap<string, V>;
  }
  const NODES: Kind<CanvasPoint> = { name: 'node', shown: () => state.positions, read: () => read.positions };
  const EDGES: Kind<CanvasEdgeStyle> = { name: 'edge', shown: () => state.styles, read: () => read.styles };

  /** Shows `value` under `key` at once and saves it with one PUT; a refusal puts back what was there, unless a later write of the same key came meanwhile. */
  async function write<V>(kind: Kind<V>, key: string, value: V, url: string): Promise<PlaceOutcome> {
    const before = kind.shown().get(key);
    const startedIn = generation;
    const mine = ++writes;
    const slot = `${kind.name}|${key}`;
    latest.set(slot, mine);
    kind.shown().set(key, value);
    try {
      await api(url, { method: 'PUT', body: value });
      return { ok: true };
    } catch (error) {
      if (latest.get(slot) === mine) {
        // Back to how it was before this write, or, when the canvas was read again meanwhile, to how that read had it.
        const back = startedIn === generation ? before : kind.read().get(key);
        if (back === undefined) kind.shown().delete(key);
        else kind.shown().set(key, back);
      }
      return { ok: false, code: problemCode(error) };
    }
  }

  function place(statusId: string, point: CanvasPoint): Promise<PlaceOutcome> {
    return write(NODES, statusId, { x: Math.round(point.x), y: Math.round(point.y) }, `${base}/nodes/${encodeURIComponent(statusId)}`);
  }

  /** ADR-0094 §3: the shape and anchors of the arrow from one status to another, saved on their own. */
  function styleEdge(fromStatusId: string, toStatusId: string, style: CanvasEdgeStyle): Promise<PlaceOutcome> {
    const value: CanvasEdgeStyle = { shape: style.shape, fromAnchor: style.fromAnchor, toAnchor: style.toAnchor };
    return write(EDGES, edgeKey(fromStatusId, toStatusId), value, `${base}/edges/${encodeURIComponent(fromStatusId)}/${encodeURIComponent(toStatusId)}`);
  }

  return { state, load, place, styleEdge };
}

export type WorkflowCanvasLayoutStore = ReturnType<typeof createWorkflowCanvasLayout>;
