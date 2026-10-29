import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { CANVAS, canvasLayout } from '../workflow-canvas';
import type { CanvasEdge, CanvasLayout } from '../workflow-canvas';
import { edgeOf } from '../workflow-editor';
import type { Edge } from '../workflow-editor';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
const statuses: Status[] = [
  status('new', 'Nuevo', 'NEW'),
  status('prog', 'En progreso', 'OPEN'),
  status('review', 'En revisión', 'OPEN'),
  status('wait', 'Esperando cliente', 'WAITING_CUSTOMER'),
  status('done', 'Resuelto', 'SOLVED'),
  status('closed', 'Cerrado', 'CLOSED'),
  status('old', 'Antiguo', 'OPEN', { archived: true }),
];
const e = (from: string, to: string): Edge => edgeOf({ fromStatusId: from, toStatusId: to });
const edgeAt = (layout: CanvasLayout, from: string, to: string): CanvasEdge => {
  const found = layout.edges.find((edge) => edge.fromStatusId === from && edge.toStatusId === to);
  if (found === undefined) throw new Error(`no edge ${from}>${to}`);
  return found;
};
const nodeAt = (layout: CanvasLayout, id: string) => layout.nodes.find((node) => node.statusId === id);

describe('the nodes of the canvas', () => {
  it('puts every active status in the column of its category, in the fixed category order, one row per status in catalogue order', () => {
    const layout = canvasLayout(statuses, []);
    expect(layout.columns.map((column) => column.category)).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    expect(layout.nodes.map((node) => [node.statusId, node.column, node.row])).toEqual([
      ['new', 0, 0],
      ['prog', 1, 0],
      ['review', 1, 1],
      ['wait', 2, 0],
      ['done', 4, 0],
      ['closed', 5, 0],
    ]);
  });

  it('places the nodes on a grid: x by column, y by row, all of the same size', () => {
    const layout = canvasLayout(statuses, []);
    const [prog, review, wait] = [nodeAt(layout, 'prog')!, nodeAt(layout, 'review')!, nodeAt(layout, 'wait')!];
    expect(review.x).toBe(prog.x);
    expect(review.y - prog.y).toBe(CANVAS.rowPitch);
    expect(wait.x - prog.x).toBe(CANVAS.columnWidth);
    expect(wait.y).toBe(prog.y);
    expect(new Set(layout.nodes.map((node) => `${String(node.width)}x${String(node.height)}`)).size).toBe(1);
  });

  it('shows an archived status only while a step still leaves it, after the active ones of its column', () => {
    expect(nodeAt(canvasLayout(statuses, [e('prog', 'old')]), 'old')).toBeUndefined();
    const layout = canvasLayout(statuses, [e('old', 'prog')]);
    expect(nodeAt(layout, 'old')).toMatchObject({ column: 1, row: 2, archived: true });
  });

  it('is the same whatever order the catalogue and the steps come in', () => {
    const steps = [e('new', 'prog'), e('prog', 'done'), e('done', 'prog'), e('prog', 'review'), e('review', 'prog'), e('wait', 'prog')];
    expect(canvasLayout([...statuses].reverse(), [...steps].reverse())).toEqual(canvasLayout(statuses, steps));
  });

  it('is large enough for every node and every column', () => {
    const layout = canvasLayout(statuses, [e('new', 'done'), e('done', 'new')]);
    for (const node of layout.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.width).toBe(CANVAS.padding * 2 + CANVAS.columnWidth * 6);
  });
});

describe('the edges of the canvas', () => {
  it('draws a step to the next column as a curve from the right side of its origin to the left side of its target', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog')]);
    const edge = edgeAt(layout, 'new', 'prog');
    const [from, to] = [nodeAt(layout, 'new')!, nodeAt(layout, 'prog')!];
    expect(edge.kind).toBe('adjacent');
    expect(edge.start).toEqual({ x: from.x + from.width, y: from.y + from.height / 2 });
    expect(edge.end).toEqual({ x: to.x, y: to.y + to.height / 2 });
    expect(edge.path.startsWith(`M ${String(edge.start.x)} ${String(edge.start.y)} C`)).toBe(true);
  });

  it('takes a step back (to an earlier column) along a lane above the nodes, so it never crosses one', () => {
    const layout = canvasLayout(statuses, [e('done', 'prog')]);
    const edge = edgeAt(layout, 'done', 'prog');
    expect(edge.kind).toBe('back');
    const top = Math.min(...layout.nodes.map((node) => node.y));
    expect(edge.label.y).toBeLessThan(top);
    expect(edge.start.x).toBe(nodeAt(layout, 'done')!.x); // leaves by the left side
    expect(edge.end.x).toBe(nodeAt(layout, 'prog')!.x + CANVAS.nodeWidth); // arrives by the right side
  });

  it('takes a step that skips columns along a lane below the nodes', () => {
    const layout = canvasLayout(statuses, [e('new', 'done')]);
    const edge = edgeAt(layout, 'new', 'done');
    expect(edge.kind).toBe('skip');
    const bottom = Math.max(...layout.nodes.map((node) => node.y + node.height));
    expect(edge.label.y).toBeGreaterThan(bottom);
  });

  it('draws the two directions between two statuses apart, never on the same line', () => {
    const across = canvasLayout(statuses, [e('prog', 'wait'), e('wait', 'prog')]);
    expect(edgeAt(across, 'prog', 'wait').kind).toBe('adjacent');
    expect(edgeAt(across, 'wait', 'prog').kind).toBe('back');
    expect(edgeAt(across, 'prog', 'wait').label).not.toEqual(edgeAt(across, 'wait', 'prog').label);

    const column = canvasLayout(statuses, [e('prog', 'review'), e('review', 'prog')]);
    const [down, up] = [edgeAt(column, 'prog', 'review'), edgeAt(column, 'review', 'prog')];
    expect([down.kind, up.kind]).toEqual(['same-column', 'same-column']);
    const node = nodeAt(column, 'prog')!;
    expect(down.label.x).toBeGreaterThan(node.x + node.width); // bulges on the right
    expect(up.label.x).toBeLessThan(node.x); // bulges on the left
  });

  it('spreads the steps that meet on one side of a node, so their ends do not overlap', () => {
    const layout = canvasLayout(statuses, [e('prog', 'wait'), e('review', 'wait')]);
    expect(edgeAt(layout, 'prog', 'wait').end.y).not.toBe(edgeAt(layout, 'review', 'wait').end.y);
  });

  it('gives overlapping lanes different heights, and lets steps that do not overlap share one', () => {
    const layout = canvasLayout(statuses, [e('done', 'new'), e('closed', 'prog'), e('closed', 'wait')]);
    const ys = ['done>new', 'closed>prog', 'closed>wait'].map((key) => layout.edges.find((edge) => edge.key === key)!.label.y);
    expect(new Set(ys).size).toBe(3);
    const apart = canvasLayout(statuses, [e('wait', 'new'), e('closed', 'done')]);
    expect(edgeAt(apart, 'wait', 'new').label.y).toBe(edgeAt(apart, 'closed', 'done').label.y);
  });

  it('leaves out, and lists, a step it cannot draw: to or from a status not on the canvas, or from a status to itself', () => {
    const layout = canvasLayout(statuses, [e('prog', 'old'), e('prog', 'ghost'), e('prog', 'prog'), e('new', 'prog')]);
    expect(layout.edges.map((edge) => edge.key)).toEqual(['new>prog']);
    expect(layout.unplaced.map((edge) => `${edge.fromStatusId}>${edge.toStatusId}`)).toEqual(['prog>ghost', 'prog>old', 'prog>prog']);
  });
});
