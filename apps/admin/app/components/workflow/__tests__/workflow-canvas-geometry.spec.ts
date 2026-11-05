import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { CANVAS, canvasLayout, nodeHeightFor, placeLabels } from '../../../utils/workflow-canvas';
import type { CanvasNode, CanvasPoint } from '../../../utils/workflow-canvas';
import { edgeKey, edgeOf } from '../../../utils/workflow-editor';
import type { Edge } from '../../../utils/workflow-editor';

const status = (id: string, name: string, category: Status['category']): Status => ({ id, name, category, archived: false, syncRole: null });
const statuses: Status[] = [
  status('new', 'Nuevo', 'NEW'),
  status('prog', 'En progreso', 'OPEN'),
  status('pending', 'Pendiente de comunicar', 'OPEN'),
  status('wait', 'Esperando cliente', 'WAITING_CUSTOMER'),
  status('review', 'En revisión interna', 'ON_HOLD'),
  status('done', 'Resuelto', 'SOLVED'),
  status('closed', 'Cerrado', 'CLOSED'),
];
const e = (from: string, to: string): Edge => edgeOf({ fromStatusId: from, toStatusId: to });
const flow = [e('new', 'prog'), e('prog', 'pending'), e('pending', 'prog'), e('prog', 'wait'), e('wait', 'prog'), e('prog', 'review'), e('review', 'prog'), e('prog', 'done'), e('done', 'closed'), e('done', 'prog'), e('wait', 'closed')];
const LONG = 'sin derivaciones abiertas';

/** The box of a label around where its text is anchored (its middle, on the baseline): this text measures 131 px at 12 px in the browser, so 5.4 px per character holds it. */
const labelBox = (at: CanvasPoint, text: string) => ({ x: at.x - (text.length * 5.4) / 2, y: at.y - 12, width: text.length * 5.4, height: 16 });
const touches = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('where a status with no saved position goes (ADR-0099 §6)', () => {
  it('leaves more than the width of a long label between two columns, and room between two rows', () => {
    expect(CANVAS.columnWidth - CANVAS.nodeWidth).toBeGreaterThanOrEqual(LONG.length * 5.3);
    expect(CANVAS.rowPitch - CANVAS.nodeHeight).toBeGreaterThanOrEqual(60);
  });

  it('never touches a saved position: the statuses with one stay exactly there', () => {
    const saved = new Map<string, CanvasPoint>([['prog', { x: 244, y: 24 }], ['closed', { x: 684, y: 112 }]]);
    const layout = canvasLayout(statuses, flow, saved);
    expect(layout.nodes.find((node) => node.statusId === 'prog')).toMatchObject({ x: 244, y: 24 });
    expect(layout.nodes.find((node) => node.statusId === 'closed')).toMatchObject({ x: 684, y: 112 });
  });
});

describe('the height of a status (ADR-0099 §3)', () => {
  it('holds two lines at the size of every other status', () => {
    for (const name of ['Nuevo', 'En progreso', 'Pendiente de comunicar', 'Esperando cliente', 'En revisión interna']) expect(nodeHeightFor(name), name).toBe(CANVAS.nodeHeight);
  });

  it('grows with a name that takes more lines, up to the longest the catalogue accepts', () => {
    const tall = nodeHeightFor('Esperando la respuesta del proveedor externo de la plataforma');
    expect(tall).toBeGreaterThan(CANVAS.nodeHeight);
    expect(nodeHeightFor('M'.repeat(100))).toBeGreaterThan(tall);
  });

  it('draws a tall status with that height, so its arrows leave from its real edge, and an unplaced status keeps clear of it', () => {
    const name = 'Esperando la respuesta del proveedor externo de la plataforma';
    const layout = canvasLayout([status('a', name, 'NEW'), status('b', 'B', 'NEW')], [], new Map());
    const [a, b] = layout.nodes as [CanvasNode, CanvasNode];
    expect(a.height).toBe(nodeHeightFor(name));
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
  });
});

describe('where the label of an arrow goes (ADR-0099 §2)', () => {
  const textOf = (keys: readonly string[]): Map<string, string> => new Map(keys.map((key) => [key, LONG]));
  const everyKey = flow.map((edge) => edgeKey(edge.fromStatusId, edge.toStatusId));

  it('goes on the middle of its arrow when nothing is there', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    const key = edgeKey('new', 'prog');
    const edge = layout.edges.find((candidate) => candidate.key === key);
    expect(placeLabels(layout, textOf([key])).get(key)).toEqual({ x: edge?.label.x, y: (edge?.label.y ?? 0) - 4 });
  });

  it('places only the arrows that have a text', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    const key = edgeKey('new', 'prog');
    expect([...placeLabels(layout, new Map([[key, LONG], [edgeKey('prog', 'done'), '']])).keys()]).toEqual([key]);
  });

  it('falls on no status and on no other label, even with every arrow labelled on the automatic layout', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    const placed = [...placeLabels(layout, textOf(everyKey)).values()].map((at) => labelBox(at, LONG));
    expect(placed).toHaveLength(flow.length);
    for (const box of placed) for (const node of layout.nodes) expect(touches(box, node), node.statusId).toBe(false);
    for (const [index, box] of placed.entries()) for (const other of placed.slice(index + 1)) expect(touches(box, other)).toBe(false);
  });

  it('falls on no status either where saved positions leave little room between them', () => {
    // The old automatic spacing, as a product saved it: 64 px between two columns of the old nodes, less with the new ones.
    const saved = new Map<string, CanvasPoint>(statuses.map((candidate, index) => [candidate.id, { x: 24 + (index % 4) * 220, y: 24 + Math.floor(index / 4) * 88 }]));
    const layout = canvasLayout(statuses, flow, saved);
    const placed = [...placeLabels(layout, textOf(everyKey)).values()].map((at) => labelBox(at, LONG));
    for (const box of placed) for (const node of layout.nodes) expect(touches(box, node), node.statusId).toBe(false);
  });

  it('is the same for the same drawing (deterministic)', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    expect(placeLabels(layout, textOf(everyKey))).toEqual(placeLabels(layout, textOf(everyKey)));
  });
});
