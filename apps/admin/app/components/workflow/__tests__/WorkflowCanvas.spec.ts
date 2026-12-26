// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { toasts } from '../../../utils/toasts';
import { anchorPoint, canvasLayout } from '../../../utils/workflow-canvas';
import { edgeOf } from '../../../utils/workflow-editor';
import WorkflowEditor from '../WorkflowEditor.vue';
import { catalogueProps, lookup, makeLayout, makeStore, refusal, statuses, teams, transition, v1, version } from './fixtures';

async function open(published = [structuredClone(v1)], nodes: Array<{ statusId: string; x: number; y: number }> = [], edges: Parameters<typeof makeLayout>[1] = []) {
  const made = makeStore(published);
  const placed = makeLayout(nodes, edges);
  const catalogue = catalogueProps();
  await made.store.load();
  const wrapper = mount(WorkflowEditor, { props: { store: made.store, statuses, teams, lookup, layout: placed.layout, ...catalogue.props }, attachTo: document.body });
  // `calls` and `behavior` are the layout's (the canvas BFF); the workflow store's fake answers through `storeBehavior`.
  return { ...made, ...placed, storeBehavior: made.behavior, catalogue, wrapper };
}
type Opened = Awaited<ReturnType<typeof open>>;
type Wrapper = Opened['wrapper'];
const showCanvas = async (wrapper: Wrapper) => {
  await wrapper.get('[data-part="open-canvas"]').trigger('click');
  await flushPromises();
};
const canvasOf = (wrapper: Wrapper) => wrapper.get('[data-part="canvas"]');
const panelOf = (wrapper: Wrapper) => wrapper.get('[data-part="panel"]');
const nodeOf = (opened: Opened, id: string) => canvasLayout(statuses, opened.store.state.draft, opened.layout.state.positions).nodes.find((node) => node.statusId === id)!;
/** Draws an arrow from the + of one status to the middle of another, as a pointer would. */
async function drawArrow(opened: Opened, from: string, to: string): Promise<void> {
  const [source, target] = [nodeOf(opened, from), nodeOf(opened, to)];
  await opened.wrapper.get(`g[data-status="${from}"] [data-part="handle"]`).trigger('pointerdown', { button: 0, clientX: source.x + source.width - 14, clientY: source.y + source.height / 2 });
  await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: target.x + target.width / 2, clientY: target.y + target.height / 2 });
}
/** Drags a node by its box from where it is by (dx, dy) screen pixels. */
async function dragNode(opened: Opened, id: string, dx: number, dy: number): Promise<void> {
  const node = nodeOf(opened, id);
  const at = { clientX: node.x + 20, clientY: node.y + 20 };
  await opened.wrapper.get(`g[data-status="${id}"]`).trigger('pointerdown', { button: 0, ...at });
  await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: at.clientX + dx, clientY: at.clientY + dy });
  await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: at.clientX + dx, clientY: at.clientY + dy });
  await flushPromises();
}
afterEach(() => {
  document.body.innerHTML = '';
  toasts.value = [];
});

// ADR-0146: what the drag does is the handle's own spec; here it stands beside the side panel, and only while there is one.
describe('resizing the side panel of the canvas', () => {
  it('offers the edge of the panel while the panel is open', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    expect(canvasOf(wrapper).find('[data-part="resize"]').exists()).toBe(false);
    await wrapper.get('g[data-status="prog"]').trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(canvasOf(wrapper).get('[data-part="resize"]').attributes('aria-controls')).toBe(panelOf(wrapper).attributes('id'));
    wrapper.unmount();
  });
});

describe('opening the canvas from the list (ADR-0093)', () => {
  it('opens on the list, with the canvas one press away in a full-screen modal that reads the saved positions', async () => {
    const opened = await open();
    const { wrapper, calls } = opened;
    expect(wrapper.find('[data-part="view"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="canvas"]').exists()).toBe(false);
    expect(wrapper.find('li[data-status="prog"]').exists()).toBe(true);
    await showCanvas(wrapper);
    const modal = wrapper.get('[data-part="canvas-modal"]');
    expect((modal.element as HTMLDialogElement).open).toBe(true);
    expect(modal.get('h2').text()).toBe(es.config.workflow.canvas.title);
    expect(canvasOf(wrapper).get('svg.canvas__svg').attributes('aria-label')).toBe(es.config.workflow.canvas.name);
    expect(calls).toEqual([{ url: '/api/products/p/workflow-canvas', method: 'GET' }]);
    wrapper.unmount();
  });

  it('closes with its button or Escape, keeps the unpublished draft and gives the focus back to the button that opened it', async () => {
    const opened = await open();
    const { wrapper, store } = opened;
    await wrapper.get('li[data-edge="new>prog"] [data-part="remove-step"]').trigger('click');
    const opener = wrapper.get('[data-part="open-canvas"]');
    (opener.element as HTMLElement).focus();
    await showCanvas(wrapper);
    expect(wrapper.find('g[data-edge="new>prog"]').exists()).toBe(false);
    await wrapper.get('[data-part="close-canvas"]').trigger('click');
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(false);
    expect(wrapper.find('[data-part="canvas"]').exists()).toBe(false);
    expect(document.activeElement).toBe(opener.element);
    expect(wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar');
    expect(store.state.draft.some((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')).toBe(false);

    await showCanvas(wrapper);
    await wrapper.get('[data-part="canvas-modal"]').trigger('close'); // of its last close: a browser delivers it a frame late
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(true);
    await wrapper.get('[data-part="canvas-modal"]').trigger('cancel');
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('still opens, laid out automatically, when the saved positions cannot be read', async () => {
    const opened = await open();
    opened.behavior.read = () => Promise.reject(refusal(500, 'UNKNOWN'));
    await showCanvas(opened.wrapper);
    expect(opened.wrapper.find('[data-part="layout-unavailable"]').exists()).toBe(true);
    expect(opened.wrapper.findAll('g[data-status]')).toHaveLength(5);
    opened.wrapper.unmount();
  });
});

describe('moving the statuses (ADR-0093)', () => {
  it('draws each status where the product keeps it, and the rest laid out automatically, without columns', async () => {
    const opened = await open(undefined, [{ statusId: 'done', x: 700, y: 300 }]);
    await showCanvas(opened.wrapper);
    expect(opened.wrapper.find('g[data-column]').exists()).toBe(false);
    expect(opened.wrapper.get('g[data-status="done"]').attributes()).toMatchObject({ 'data-x': '700', 'data-y': '300' });
    expect(opened.wrapper.get('g[data-status="new"]').attributes()).toMatchObject({ 'data-x': '24', 'data-y': '24' });
    opened.wrapper.unmount();
  });

  it('saves one node, where it was dropped, with one request', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const before = nodeOf(opened, 'wait');
    await dragNode(opened, 'wait', 60, 140);
    expect(opened.calls.filter((call) => call.method === 'PUT')).toEqual([{ url: '/api/products/p/workflow-canvas/nodes/wait', method: 'PUT', body: { x: before.x + 60, y: before.y + 140 } }]);
    expect(opened.wrapper.get('g[data-status="wait"]').attributes()).toMatchObject({ 'data-x': String(before.x + 60), 'data-y': String(before.y + 140) });
    opened.wrapper.unmount();
  });

  it('keeps the other statuses still while a node is being dragged over their place', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const others = () => opened.wrapper.findAll('g[data-status]').filter((g) => g.attributes('data-status') !== 'closed').map((g) => [g.attributes('data-status'), g.attributes('data-x'), g.attributes('data-y')]);
    const before = others();
    const [closed, fresh] = [nodeOf(opened, 'closed'), nodeOf(opened, 'new')];
    await opened.wrapper.get('g[data-status="closed"]').trigger('pointerdown', { button: 0, clientX: closed.x + 20, clientY: closed.y + 20 });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: fresh.x + 20, clientY: fresh.y + 20 }); // over the first status
    expect(opened.wrapper.get('g[data-status="closed"]').attributes()).toMatchObject({ 'data-x': String(fresh.x), 'data-y': String(fresh.y) });
    expect(others()).toEqual(before);
    opened.wrapper.unmount();
  });

  it('puts the node back and says why when the save is refused', async () => {
    const opened = await open();
    opened.behavior.place = () => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'));
    await showCanvas(opened.wrapper);
    const before = nodeOf(opened, 'wait');
    await dragNode(opened, 'wait', 60, 140);
    expect(opened.wrapper.get('g[data-status="wait"]').attributes()).toMatchObject({ 'data-x': String(before.x), 'data-y': String(before.y) });
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    opened.wrapper.unmount();
  });

  it('does not save a press that barely moved', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await dragNode(opened, 'wait', 1, 1);
    expect(opened.calls.some((call) => call.method === 'PUT')).toBe(false);
    opened.wrapper.unmount();
  });

  it('moves a focused status with Alt and the arrow keys, saving each step', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const before = nodeOf(opened, 'new');
    const node = opened.wrapper.get('g[data-status="new"]');
    expect(node.attributes('tabindex')).toBe('0');
    await node.trigger('keydown', { key: 'ArrowRight' }); // without Alt: nothing
    await node.trigger('keydown', { key: 'ArrowRight', altKey: true });
    await flushPromises();
    expect(opened.calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ x: before.x + 20, y: before.y }]);
    opened.wrapper.unmount();
  });
});

describe('the canvas', () => {
  it('draws every active status, and the archived one only while a step leaves it, without a + on it', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    expect(wrapper.findAll('g[data-status]').map((node) => node.attributes('data-status'))).toEqual(['new', 'prog', 'wait', 'done', 'closed']);
    expect(wrapper.get('g[data-status="prog"]').attributes('aria-label')).toBe('En progreso (Abierto)');
    wrapper.unmount();

    const archived = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
    await showCanvas(archived.wrapper);
    expect(archived.wrapper.get('g[data-status="old"]').text()).toContain(es.config.archived);
    expect(archived.wrapper.find('g[data-status="old"] [data-part="handle"]').exists()).toBe(false);
    archived.wrapper.unmount();
  });

  it('draws one arrow per step of the draft, each a named button labelled only with what it asks (ADR-0099 §2)', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const arrows = wrapper.findAll('g[data-edge]');
    expect(arrows.map((arrow) => arrow.attributes('data-edge')).sort()).toEqual(['done>closed', 'done>prog', 'new>prog', 'prog>done', 'prog>wait', 'wait>prog']);
    const solved = wrapper.get('g[data-edge="prog>done"]');
    expect(solved.attributes('role')).toBe('button');
    expect(solved.attributes('tabindex')).toBe('0');
    expect(solved.attributes('aria-label')).toBe('Paso de En progreso a Resuelto');
    expect(wrapper.get('[data-edge-label="prog>done"]').text()).toBe(es.config.workflow.canvas.validator);
    expect(wrapper.find('[data-edge-label="new>prog"]').exists()).toBe(false); // no condition, no words: it stops naming its target
    expect(wrapper.get('g[data-edge="new>prog"]').attributes('aria-label')).toBe('Paso de Nuevo a En progreso'); // the name still says both ends
    wrapper.unmount();
  });

  it('opens the side panel for a new step when an arrow is drawn from one status to another, with that target chosen', async () => {
    const opened = await open();
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    await drawArrow(opened, 'prog', 'closed');
    const panel = panelOf(wrapper);
    expect(panel.get('h2').text()).toBe('Nuevo paso desde En progreso');
    expect((panel.get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('closed');
    await panel.get('[data-part="role"] select').setValue('SUPERVISOR');
    await panel.get('form').trigger('submit');
    expect(store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'closed', minimumRole: 'SUPERVISOR' }));
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    expect(wrapper.find('g[data-edge="prog>closed"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('opens the step that already exists when the arrow is drawn again, and ignores an arrow dropped on nothing', async () => {
    const opened = await open();
    const { wrapper } = opened;
    await showCanvas(wrapper);
    await drawArrow(opened, 'prog', 'wait');
    expect(panelOf(wrapper).get('h2').text()).toBe('Paso de En progreso a Esperando cliente');
    await panelOf(wrapper).get('[data-part="close-panel"]').trigger('click');
    const prog = nodeOf(opened, 'prog');
    await wrapper.get('g[data-status="prog"] [data-part="handle"]').trigger('pointerdown', { button: 0, clientX: prog.x + prog.width - 14, clientY: prog.y + prog.height / 2 });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: 1, clientY: 1 }); // far from any status
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('forces the open-escalations validator on a new step into a SOLVED status, exactly as the list does', async () => {
    const opened = await open([version(1, [transition('new', 'prog'), transition('prog', 'wait'), transition('wait', 'prog')])]);
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    await drawArrow(opened, 'wait', 'done');
    const box = panelOf(wrapper).get('[data-part="validator"] input').element as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect(panelOf(wrapper).get('[data-part="validator-note"]').text()).toBe(es.config.workflow.step.validatorRequired);
    await panelOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'wait', toStatusId: 'done', validators: ['NO_OPEN_ESCALATIONS'] }));
    wrapper.unmount();
  });

  it('flags a step into a SOLVED status loaded without the validator, and the panel saves it with it', async () => {
    const opened = await open([version(1, [transition('new', 'prog'), transition('prog', 'done')])]);
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    expect(wrapper.get('g[data-edge="prog>done"]').classes()).toContain('edge--flagged');
    expect(wrapper.find('[data-issue="SOLVED_NEEDS_VALIDATOR"]').exists()).toBe(true);
    await wrapper.get('g[data-edge="prog>done"]').trigger('keydown', { key: 'Enter' });
    await panelOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft.find((edge) => edge.toStatusId === 'done')?.validators).toEqual(['NO_OPEN_ESCALATIONS']);
    expect(wrapper.find('[data-issue="SOLVED_NEEDS_VALIDATOR"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('edits the step of a chosen arrow and removes it from the panel', async () => {
    const opened = await open();
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    await wrapper.get('g[data-edge="new>prog"]').trigger('click');
    expect(wrapper.get('g[data-edge="new>prog"]').attributes('aria-pressed')).toBe('true');
    expect((panelOf(wrapper).get('[data-part="origin"] select').element as HTMLSelectElement).value).toBe('new');
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('prog');
    await panelOf(wrapper).get('[data-part="assignee-only"] input').setValue(true);
    await panelOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft.find((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')?.assigneeOnly).toBe(true);
    expect(wrapper.get('[data-edge-label="new>prog"] [data-part="edge-conditions"]').text()).toBe(es.config.workflow.canvas.assignee);

    await wrapper.get('g[data-edge="new>prog"]').trigger('click');
    await panelOf(wrapper).get('[data-part="remove-step"]').trigger('click');
    expect(store.state.draft.some((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')).toBe(false);
    expect(wrapper.find('g[data-edge="new>prog"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reaches a new step from the keyboard: the + of a status opens the panel to choose the target', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const handle = wrapper.get('g[data-status="closed"] [data-part="handle"]');
    expect(handle.attributes('role')).toBe('button');
    expect(handle.attributes('aria-label')).toBe('Añadir un paso desde Cerrado');
    await handle.trigger('keydown', { key: 'Enter' });
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    expect(document.activeElement).toBe(panelOf(wrapper).get('h2').element);
    wrapper.unmount();
  });

  it('lists a step it cannot draw, so it can still be removed', async () => {
    const opened = await open([version(1, [transition('new', 'prog'), transition('prog', 'old')])]);
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    const unplaced = wrapper.get('[data-part="unplaced"]');
    expect(unplaced.text()).toContain('En progreso → Antiguo');
    await unplaced.get('[data-part="remove-step"]').trigger('click');
    expect(store.state.draft.some((edge) => edge.toStatusId === 'old')).toBe(false);
    wrapper.unmount();
  });

  it('zooms with its buttons within bounds, and never stores anything', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const group = () => canvasOf(wrapper).get('svg.canvas__svg > g');
    await wrapper.get('[data-part="zoom-in"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(1.25)');
    for (let i = 0; i < 6; i += 1) await wrapper.get('[data-part="zoom-out"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(0.5)');
    expect((wrapper.get('[data-part="zoom-out"]').element as HTMLButtonElement).disabled).toBe(true);
    await wrapper.get('[data-part="zoom-fit"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(1)');
    expect(localStorage.length).toBe(0);
    wrapper.unmount();
  });
});

describe('pressing the + of a status with a pointer', () => {
  it('opens the panel to choose the target when the + is pressed and released without moving, with no click event at all', async () => {
    const opened = await open();
    const { wrapper } = opened;
    await showCanvas(wrapper);
    const node = nodeOf(opened, 'closed');
    const at = { clientX: node.x + node.width - 14, clientY: node.y + node.height / 2 };
    await wrapper.get('g[data-status="closed"] [data-part="handle"]').trigger('pointerdown', { button: 0, ...at });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, ...at });
    expect(panelOf(wrapper).get('h2').text()).toBe('Nuevo paso desde Cerrado');
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('opens the panel to choose the target when a short drag ends back on the same status', async () => {
    const opened = await open();
    const { wrapper } = opened;
    await showCanvas(wrapper);
    const node = nodeOf(opened, 'closed');
    await wrapper.get('g[data-status="closed"] [data-part="handle"]').trigger('pointerdown', { button: 0, clientX: node.x + node.width - 14, clientY: node.y + 10 });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: node.x + 20, clientY: node.y + 30 });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: node.x + 20, clientY: node.y + 30 });
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('does not open the panel twice when the browser also sends the click of that press', async () => {
    const opened = await open();
    const { wrapper } = opened;
    await showCanvas(wrapper);
    const node = nodeOf(opened, 'closed');
    const at = { clientX: node.x + node.width - 14, clientY: node.y + node.height / 2 };
    const handle = wrapper.get('g[data-status="closed"] [data-part="handle"]');
    await handle.trigger('pointerdown', { button: 0, ...at });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, ...at });
    await panelOf(wrapper).get('[data-part="role"] select').setValue('SUPERVISOR');
    await handle.trigger('click', { detail: 1 });
    expect((panelOf(wrapper).get('[data-part="role"] select').element as HTMLSelectElement).value).toBe('SUPERVISOR');
    wrapper.unmount();
  });
});

describe('the side panel follows the draft', () => {
  it('closes the panel of a step that leaves the draft from elsewhere', async () => {
    const opened = await open();
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    await wrapper.get('g[data-edge="new>prog"]').trigger('click');
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(true);
    store.dropEdge('new', 'prog');
    await nextTick();
    await nextTick();
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('only offers to remove a step that leaves an archived status, with no form to edit it', async () => {
    const opened = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
    const { wrapper, store } = opened;
    await showCanvas(wrapper);
    await wrapper.get('g[data-edge="old>prog"]').trigger('click');
    const panel = panelOf(wrapper);
    expect(panel.text()).toContain(es.config.workflow.canvas.archivedSource);
    expect(panel.find('form').exists()).toBe(false);
    expect(panel.find('[data-part="submit"]').exists()).toBe(false);
    await panel.get('[data-part="remove-step"]').trigger('click');
    expect(store.state.draft.some((edge) => edge.fromStatusId === 'old')).toBe(false);
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('moving around the canvas', () => {
  const transformOf = (wrapper: Wrapper) => canvasOf(wrapper).get('svg.canvas__svg > g').attributes('transform');

  it('pans by dragging the empty background', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    await wrapper.get('[data-part="background"]').trigger('pointerdown', { button: 0, clientX: 10, clientY: 10 });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: 60, clientY: 30 });
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: 60, clientY: 30 });
    expect(transformOf(wrapper)).toBe('translate(50 20) scale(1)');
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: 200, clientY: 200 });
    expect(transformOf(wrapper)).toBe('translate(50 20) scale(1)'); // the drag ended with the release
    wrapper.unmount();
  });

  it('pans with the arrow keys and zooms with + and − while the canvas has focus', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const svg = canvasOf(wrapper).get('svg.canvas__svg');
    await svg.trigger('keydown', { key: 'ArrowLeft' });
    await svg.trigger('keydown', { key: 'ArrowUp' });
    expect(transformOf(wrapper)).toBe('translate(40 40) scale(1)');
    await svg.trigger('keydown', { key: 'ArrowRight' });
    await svg.trigger('keydown', { key: 'ArrowDown' });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    await svg.trigger('keydown', { key: '+' });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1.25)');
    await svg.trigger('keydown', { key: '-' });
    await svg.trigger('keydown', { key: '-' });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(0.75)');
    wrapper.unmount();
  });

  it('does not move when the keys are pressed on an arrow inside the canvas', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    await wrapper.get('g[data-edge="new>prog"]').trigger('keydown', { key: 'ArrowLeft' });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    wrapper.unmount();
  });

  it('zooms with Ctrl and the wheel, and leaves the plain wheel to scroll the page', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('wheel', { deltaY: -100 });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('wheel', { deltaY: -100, ctrlKey: true });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1.25)');
    await canvasOf(wrapper).get('svg.canvas__svg').trigger('wheel', { deltaY: 100, metaKey: true });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    wrapper.unmount();
  });
});

describe('the status mode of the side panel (ADR-0093 §4)', () => {
  /** Presses a node without moving it, as a click with a pointer. */
  async function choose(opened: Opened, id: string): Promise<void> {
    const node = nodeOf(opened, id);
    const at = { clientX: node.x + 20, clientY: node.y + 20 };
    await opened.wrapper.get(`g[data-status="${id}"]`).trigger('pointerdown', { button: 0, ...at });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, ...at });
  }

  it('shows the category of a chosen status read only: there is no control to change it', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await choose(opened, 'prog');
    const panel = panelOf(opened.wrapper);
    expect(panel.attributes('data-mode')).toBe('status');
    expect(panel.get('h2').text()).toBe('En progreso');
    expect(panel.get('[data-part="status-category"]').text()).toBe('Abierto');
    expect(panel.find('select').exists()).toBe(false);
    expect(panel.findAll('input').map((input) => (input.element as HTMLInputElement).value)).toEqual(['En progreso']); // the name, and nothing else
    expect(panel.text()).toContain(es.config.workflow.canvas.categoryFixed);
    expect(opened.calls.some((call) => call.method === 'PUT')).toBe(false); // a press is not a move
    opened.wrapper.unmount();
  });

  it('opens from the keyboard with Enter on a status, and Escape closes the panel, not the canvas', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-status="wait"]').trigger('keydown', { key: 'Enter' });
    expect(panelOf(opened.wrapper).get('h2').text()).toBe('Esperando cliente');
    await panelOf(opened.wrapper).trigger('keydown', { key: 'Escape' });
    expect(opened.wrapper.find('[data-part="panel"]').exists()).toBe(false);
    expect((opened.wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(true);
    opened.wrapper.unmount();
  });

  it('renames through the catalogue action, at once, and says a refusal in words', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await choose(opened, 'wait');
    const panel = panelOf(opened.wrapper);
    await panel.get('[data-part="status-name"] input').setValue('  Esperando respuesta ');
    await panel.get('[data-part="rename-status"]').trigger('submit');
    await flushPromises();
    expect(opened.catalogue.actions).toEqual([{ kind: 'status.rename', productId: 'p', statusId: 'wait', name: 'Esperando respuesta' }]);

    opened.catalogue.behavior.answer = () => ({ ok: false, code: 'STATUS_NAME_TAKEN' });
    await panel.get('[data-part="status-name"] input').setValue('Nuevo');
    await panel.get('[data-part="rename-status"]').trigger('submit');
    await flushPromises();
    expect(panel.get('[data-part="rename-error"]').text()).toBe(es.errors.STATUS_NAME_TAKEN);
    opened.wrapper.unmount();
  });

  it('archives through the catalogue action and says why the API refused it', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await choose(opened, 'new');
    expect(panelOf(opened.wrapper).find('[data-part="archive-status"]').exists()).toBe(false); // the default NEW status cannot be archived
    await panelOf(opened.wrapper).get('[data-part="close-panel"]').trigger('click');

    opened.catalogue.behavior.answer = () => ({ ok: false, code: 'STATUS_ARCHIVE_NOT_ALLOWED' });
    await choose(opened, 'closed');
    await panelOf(opened.wrapper).get('[data-part="archive-status"]').trigger('click');
    await flushPromises();
    expect(opened.catalogue.actions).toEqual([{ kind: 'status.archive', productId: 'p', statusId: 'closed' }]);
    expect(panelOf(opened.wrapper).get('[data-part="archive-error"]').text()).toBe(es.errors.STATUS_ARCHIVE_NOT_ALLOWED);

    opened.catalogue.behavior.answer = () => ({ ok: true });
    await panelOf(opened.wrapper).get('[data-part="archive-status"]').trigger('click');
    await flushPromises();
    expect(opened.wrapper.find('[data-part="panel"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });

  it('closes the panel of a status that leaves the catalogue, and never turns it into the new status form', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await choose(opened, 'closed');
    expect(panelOf(opened.wrapper).attributes('data-mode')).toBe('status');
    await opened.wrapper.setProps({ statuses: statuses.filter((status) => status.id !== 'closed') });
    expect(opened.wrapper.find('[data-part="create-status"]').exists()).toBe(false);
    expect(opened.wrapper.find('[data-part="panel"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });

  it('creates a status only with a category chosen, the one place where a category is chosen', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="new-status"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    expect(panel.attributes('data-mode')).toBe('new-status');
    await panel.get('[data-part="new-status-name"] input').setValue('Esperando proveedor');
    await panel.get('[data-part="create-status"]').trigger('submit');
    await flushPromises();
    expect(panel.get('[data-part="category-error"]').text()).toBe(es.config.workflow.canvas.categoryRequired);
    expect(opened.catalogue.actions).toEqual([]);
    await panel.get('[data-part="new-status-category"] select').setValue('WAITING_CUSTOMER');
    await panel.get('[data-part="create-status"]').trigger('submit');
    await flushPromises();
    expect(opened.catalogue.actions).toEqual([{ kind: 'status.add', productId: 'p', name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' }]);
    expect(opened.wrapper.find('[data-part="panel"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });
});

describe('the transition mode of the side panel (ADR-0093 §5)', () => {
  it('moves a step to another target, keeping what it asks', async () => {
    const opened = await open([version(1, [transition('new', 'prog', { conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: false, teamIds: [] } }), transition('prog', 'wait')])]);
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="new>prog"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    await panel.get('[data-part="target"] select').setValue('wait');
    await panel.get('form').trigger('submit');
    expect(opened.store.state.draft.some((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')).toBe(false);
    expect(opened.store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'new', toStatusId: 'wait', minimumRole: 'SUPERVISOR' }));
    opened.wrapper.unmount();
  });

  it('moves a step to another origin, and offers as targets only statuses the new origin has no step to', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="new>prog"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    await panel.get('[data-part="origin"] select').setValue('closed');
    expect(panel.findAll('[data-part="target"] option').map((option) => option.attributes('value'))).toEqual(['', 'new', 'prog', 'wait', 'done']);
    expect((panel.get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('prog');
    await panel.get('form').trigger('submit');
    expect(opened.store.state.draft.some((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')).toBe(false);
    expect(opened.store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'closed', toStatusId: 'prog' }));
    opened.wrapper.unmount();
  });

  it('asks for both ends of a new step before saving it', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="new-step"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    const before = opened.store.state.draft.length;
    await panel.get('form').trigger('submit');
    expect(panel.get('[data-part="endpoint-error"]').text()).toBe(es.config.workflow.canvas.originRequired);
    await panel.get('[data-part="origin"] select').setValue('wait');
    await panel.get('form').trigger('submit');
    expect(panel.get('[data-part="endpoint-error"]').text()).toBe(es.config.workflow.step.targetRequired);
    expect(opened.store.state.draft).toHaveLength(before);
    await panel.get('[data-part="target"] select').setValue('closed');
    await panel.get('form').trigger('submit');
    expect(opened.store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'wait', toStatusId: 'closed' }));
    opened.wrapper.unmount();
  });

  it('forces the open-escalations validator when a step is moved into a SOLVED status, exactly as the list does (golden rule 6)', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="wait>prog"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    expect((panel.get('[data-part="validator"] input').element as HTMLInputElement).disabled).toBe(false);
    await panel.get('[data-part="target"] select').setValue('done');
    const box = panel.get('[data-part="validator"] input').element as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    await panel.get('form').trigger('submit');
    expect(opened.store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'wait', toStatusId: 'done', validators: ['NO_OPEN_ESCALATIONS'] }));
    opened.wrapper.unmount();
  });
});

describe('the provisional arrow of a new step (ADR-0094 §4)', () => {
  const provisional = (wrapper: Wrapper) => wrapper.find('[data-part="provisional-edge"]');

  it('draws the arrow between the chosen origin and target while the panel creates the step, follows the choice and goes on cancel', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="new-step"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    await panel.get('[data-part="origin"] select').setValue('wait');
    expect(provisional(opened.wrapper).exists()).toBe(false);
    await panel.get('[data-part="target"] select').setValue('closed');
    expect(provisional(opened.wrapper).attributes('data-edge')).toBe('wait>closed');
    expect(opened.wrapper.find('g[data-edge="wait>closed"]').exists()).toBe(false);
    await panel.get('[data-part="target"] select').setValue('new');
    expect(provisional(opened.wrapper).attributes('data-edge')).toBe('wait>new');
    await panel.get('[data-part="close-panel"]').trigger('click');
    expect(provisional(opened.wrapper).exists()).toBe(false);
    expect(opened.store.state.draft.some((edge) => edge.fromStatusId === 'wait' && edge.toStatusId === 'new')).toBe(false);
    expect(opened.calls.filter((call) => call.method === 'PUT')).toEqual([]);
    opened.wrapper.unmount();
  });

  it('turns into a step of the draft when the panel saves it', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await drawArrow(opened, 'prog', 'closed');
    expect(provisional(opened.wrapper).attributes('data-edge')).toBe('prog>closed');
    await panelOf(opened.wrapper).get('form').trigger('submit');
    expect(provisional(opened.wrapper).exists()).toBe(false);
    expect(opened.wrapper.find('g[data-edge="prog>closed"]').exists()).toBe(true);
    opened.wrapper.unmount();
  });

  it('draws none while an existing step is edited', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="wait>prog"]').trigger('click');
    await panelOf(opened.wrapper).get('[data-part="target"] select').setValue('closed');
    expect(provisional(opened.wrapper).exists()).toBe(false);
    opened.wrapper.unmount();
  });
});

describe('the anchors and shape of an arrow (ADR-0094)', () => {
  const anchors = (wrapper: Wrapper) => wrapper.findAll('[data-part="anchor"]');
  const endpoint = (wrapper: Wrapper, end: 'from' | 'to') => wrapper.get(`[data-part="endpoint"][data-end="${end}"]`);
  const puts = (opened: Opened) => opened.calls.filter((call) => call.method === 'PUT');
  /** Drags the end of the chosen arrow from where it is drawn to `to`, in canvas units (the canvas opens at zoom 1 with its corner at the origin). */
  async function dragEnd(opened: Opened, end: 'from' | 'to', to: { x: number; y: number }): Promise<void> {
    const handle = endpoint(opened.wrapper, end);
    const at = { clientX: Number(handle.attributes('cx')), clientY: Number(handle.attributes('cy')) };
    await handle.trigger('pointerdown', { button: 0, ...at });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: to.x, clientY: to.y });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: to.x, clientY: to.y });
    await flushPromises();
  }

  it('shows the twelve anchors of both statuses and the two ends only while an arrow is chosen', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    expect(anchors(opened.wrapper)).toHaveLength(0);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    expect(anchors(opened.wrapper)).toHaveLength(24);
    expect(opened.wrapper.findAll('[data-part="endpoint"]')).toHaveLength(2);
    await panelOf(opened.wrapper).get('[data-part="close-panel"]').trigger('click');
    expect(anchors(opened.wrapper)).toHaveLength(0);
    opened.wrapper.unmount();
  });

  it('shows no anchors nor draggable ends for a step that leaves an archived status, which can only be removed', async () => {
    const opened = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="old>prog"]').trigger('click');
    expect(panelOf(opened.wrapper).text()).toContain(es.config.workflow.canvas.archivedSource);
    expect(anchors(opened.wrapper)).toHaveLength(0);
    expect(opened.wrapper.findAll('[data-part="endpoint"]')).toHaveLength(0);
    expect(puts(opened)).toEqual([]);
    opened.wrapper.unmount();
  });

  it('pins an end by dragging it onto another anchor of the same status, saving that arrow alone', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    const target = anchorPoint(nodeOf(opened, 'wait'), 'bottom-center');
    await dragEnd(opened, 'to', target);
    expect(puts(opened)).toEqual([{ url: '/api/products/p/workflow-canvas/edges/prog/wait', method: 'PUT', body: { shape: 'curved', fromAnchor: null, toAnchor: 'bottom-center' } }]);
    expect(opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d')).toMatch(new RegExp(`${String(target.x)} ${String(target.y)}$`));
    expect((panelOf(opened.wrapper).get('[data-part="edge-to-anchor"] select').element as HTMLSelectElement).value).toBe('bottom-center');
    opened.wrapper.unmount();
  });

  it('leaves the arrow as it was when the end is dropped away from the anchors of its status', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    const before = opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d');
    const done = nodeOf(opened, 'closed');
    await dragEnd(opened, 'from', { x: done.x + done.width / 2, y: done.y }); // an anchor of another status
    expect(puts(opened)).toEqual([]);
    expect(opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d')).toBe(before);
    opened.wrapper.unmount();
  });

  it('switches an arrow to straight and puts a pinned end back to automatic from the panel', async () => {
    const opened = await open(undefined, [], [{ fromStatusId: 'prog', toStatusId: 'wait', shape: 'curved', fromAnchor: 'top-start', toAnchor: null }]);
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    expect((panel.get('[data-part="edge-from-anchor"] select').element as HTMLSelectElement).value).toBe('top-start');
    await panel.get('[data-part="edge-shape"] select').setValue('straight');
    await flushPromises();
    // Straight is an orthogonal connector (ADR-0094 §2, 2026-10-29): every segment is horizontal or vertical.
    const corners = (opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d') ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    expect(corners.length).toBeGreaterThanOrEqual(4);
    for (let i = 2; i < corners.length; i += 2) expect(corners[i] === corners[i - 2] || corners[i + 1] === corners[i - 1]).toBe(true);
    await panel.get('[data-part="edge-from-anchor"] select').setValue('auto');
    await flushPromises();
    expect(puts(opened).map((call) => call.body)).toEqual([
      { shape: 'straight', fromAnchor: 'top-start', toAnchor: null },
      { shape: 'straight', fromAnchor: null, toAnchor: null },
    ]);
    opened.wrapper.unmount();
  });

  it('puts the arrow back and says why when the save is refused', async () => {
    const opened = await open();
    opened.behavior.place = () => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'));
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    const before = opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d');
    await panelOf(opened.wrapper).get('[data-part="edge-shape"] select').setValue('straight');
    await flushPromises();
    expect(opened.wrapper.get('g[data-edge="prog>wait"] .edge__line').attributes('d')).toBe(before);
    expect((panelOf(opened.wrapper).get('[data-part="edge-shape"] select').element as HTMLSelectElement).value).toBe('curved');
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    opened.wrapper.unmount();
  });
});

describe('the draft on the canvas (ADR-0099 §1)', () => {
  const head = (wrapper: Wrapper) => wrapper.get('[data-part="canvas-modal"]');

  it('says in words the version the draft is based on and how many changes wait to be published', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    expect(head(opened.wrapper).get('[data-part="canvas-based-on"]').text()).toBe('Basado en la versión 1');
    expect(head(opened.wrapper).get('[data-part="canvas-changes"]').text()).toBe('Sin cambios');
    opened.store.dropEdge('new', 'prog');
    await nextTick();
    await nextTick();
    expect(head(opened.wrapper).get('[data-part="canvas-changes"]').text()).toBe('1 cambio sin publicar');
    opened.wrapper.unmount();
  });

  it('marks a step that waits to be published on its arrow and in its name, and only that one', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    expect(opened.wrapper.findAll('[data-part="edge-unpublished"]')).toHaveLength(0);
    await drawArrow(opened, 'prog', 'closed');
    await panelOf(opened.wrapper).get('form').trigger('submit');
    const added = opened.wrapper.get('g[data-edge="prog>closed"]');
    const label = opened.wrapper.get('[data-edge-label="prog>closed"]');
    expect(label.get('[data-part="edge-unpublished"]').text()).toBe(es.config.workflow.canvas.unpublished);
    expect(label.find('[data-part="edge-conditions"]').exists()).toBe(false);
    expect(added.classes()).toContain('edge--unpublished');
    expect(added.attributes('aria-label')).toBe('Paso de En progreso a Cerrado, sin publicar');
    expect(opened.wrapper.findAll('[data-part="edge-unpublished"]')).toHaveLength(1);
    opened.wrapper.unmount();
  });

  it('names a step that is both unpublished and to review with both states, as the eye sees them', async () => {
    const opened = await open([version(1, [transition('new', 'prog'), transition('prog', 'done')])]);
    await showCanvas(opened.wrapper);
    const arrow = () => opened.wrapper.get('g[data-edge="prog>done"]');
    expect(arrow().attributes('aria-label')).toBe('Paso de En progreso a Resuelto, para revisar');
    opened.store.setEdge(edgeOf({ fromStatusId: 'prog', toStatusId: 'done', minimumRole: 'SUPERVISOR' })); // changed, and still without the check it needs
    await nextTick();
    await nextTick();
    expect(arrow().classes()).toEqual(expect.arrayContaining(['edge--flagged', 'edge--unpublished']));
    expect(opened.wrapper.get('[data-edge-label="prog>done"] [data-part="edge-unpublished"]').text()).toBe(es.config.workflow.canvas.unpublished);
    expect(arrow().attributes('aria-label')).toBe('Paso de En progreso a Resuelto, sin publicar, para revisar');
    opened.wrapper.unmount();
  });

  it('says both things on a step that is changed and has a condition', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="new>prog"]').trigger('click');
    await panelOf(opened.wrapper).get('[data-part="assignee-only"] input').setValue(true);
    await panelOf(opened.wrapper).get('form').trigger('submit');
    const label = opened.wrapper.get('[data-edge-label="new>prog"]');
    expect(label.get('[data-part="edge-unpublished"]').text()).toBe(es.config.workflow.canvas.unpublished);
    expect(label.get('[data-part="edge-conditions"]').text()).toBe(es.config.workflow.canvas.assignee);
    opened.wrapper.unmount();
  });

  it('says a moved status is already saved, and stops saying it after another change', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    expect(opened.wrapper.find('[data-part="canvas-placed"]').exists()).toBe(false);
    await dragNode(opened, 'wait', 60, 140);
    expect(opened.wrapper.get('[data-part="canvas-placed"]').text()).toBe(es.config.workflow.canvas.placed);
    expect(head(opened.wrapper).get('[data-part="canvas-changes"]').text()).toBe('Sin cambios'); // a move is no change of the draft
    opened.store.dropEdge('new', 'prog');
    await nextTick();
    await nextTick();
    expect(opened.wrapper.find('[data-part="canvas-placed"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });

  it('does not say a move is saved when the save is refused', async () => {
    const opened = await open();
    opened.behavior.place = () => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'));
    await showCanvas(opened.wrapper);
    await dragNode(opened, 'wait', 60, 140);
    expect(opened.wrapper.find('[data-part="canvas-placed"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });
});

describe('«Revisar y publicar» (ADR-0099 §1)', () => {
  it('closes the canvas and takes the focus to the pending changes of the list, publishing nothing', async () => {
    const opened = await open();
    const { wrapper, store, storeBehavior } = opened;
    let published = 0;
    storeBehavior.publishing = () => {
      published += 1;
      return Promise.reject(refusal(500, 'UNKNOWN'));
    };
    store.dropEdge('new', 'prog');
    await showCanvas(wrapper);
    await wrapper.get('[data-part="review"]').trigger('click');
    await flushPromises();
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('[data-part="pending"]').element);
    expect(published).toBe(0);
    expect(wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar');
    wrapper.unmount();
  });

  it('is the only way out towards publishing: the canvas has no publish button of its own, and with no change there is nothing to review', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const modal = opened.wrapper.get('[data-part="canvas-modal"]');
    expect(modal.find('[data-part="publish"]').exists()).toBe(false);
    expect((modal.get('[data-part="review"]').element as HTMLButtonElement).disabled).toBe(true);
    opened.wrapper.unmount();
  });
});

describe('the label of an arrow', () => {
  it('opens its step when pressed, like the arrow', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-edge-label="prog>done"]').trigger('click');
    expect(panelOf(opened.wrapper).get('h2').text()).toBe('Paso de En progreso a Resuelto');
    opened.wrapper.unmount();
  });
});

describe('the top bar of the canvas', () => {
  it('moves the help to a toggletip that opens only when pressed, closed at first', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const modal = opened.wrapper.get('[data-part="canvas-modal"]');
    expect(modal.text()).not.toContain(es.config.workflow.canvas.hint);
    const help = modal.get('[data-part="canvas-help"] button');
    expect(help.attributes('aria-label')).toBe(es.config.workflow.canvas.howTo);
    await help.trigger('mouseenter');
    await help.trigger('pointerenter');
    expect(modal.text()).not.toContain(es.config.workflow.canvas.hint);
    await help.trigger('click');
    expect(modal.text()).toContain(es.config.workflow.canvas.hint);
    opened.wrapper.unmount();
  });
});

describe('the nodes of the canvas (ADR-0099 §3)', () => {
  const longName = 'Pendiente de comunicar a todos los interesados';
  const named = statuses.map((status) => (status.id === 'wait' ? { ...status, name: longName } : status));

  it('stamps every status with the seal of its category, kanji and all, without saying it twice to assistive technology', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const seal = wrapper.get('g[data-status="wait"] .seal');
    expect(seal.get('[data-part="seal"]').text()).toBe('待');
    expect(seal.attributes('aria-hidden')).toBe('true');
    expect(wrapper.get('g[data-status="done"] [data-part="seal"]').text()).toBe('済');
    wrapper.unmount();
  });

  it('never cuts a name', async () => {
    const made = makeStore([structuredClone(v1)]);
    await made.store.load();
    const lookupOf = createLookup({ defaultNewStatusId: 'new', statuses: named, topics: [], teams, agents: [], companies: [] });
    const wrapper = mount(WorkflowEditor, { props: { store: made.store, statuses: named, teams, lookup: lookupOf, layout: makeLayout().layout, ...catalogueProps().props }, attachTo: document.body });
    await showCanvas(wrapper);
    expect(wrapper.get('g[data-status="wait"] [data-part="status-name"]').text()).toBe(longName);
    wrapper.unmount();
  });
});

describe('the targets of the canvas keep their size on screen (ADR-0099 §4)', () => {
  const scaleOf = (transform: string | undefined): number => Number(/scale\(([\d.]+)\)/.exec(transform ?? '')?.[1]);

  it('draws the + at 24 px with a 44 px active area, and undoes the zoom on them', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const handle = () => opened.wrapper.get('g[data-status="prog"] [data-part="handle"]');
    expect(handle().get('circle').attributes('r')).toBe('12');
    expect(handle().get('.node__handle-hit').attributes()).toMatchObject({ width: '44', height: '44' });
    expect(scaleOf(handle().attributes('transform'))).toBe(1);
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click');
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click'); // 0.5
    expect(scaleOf(handle().attributes('transform'))).toBe(2);
    for (let i = 0; i < 6; i += 1) await opened.wrapper.get('[data-part="zoom-in"]').trigger('click'); // 2
    expect(scaleOf(handle().attributes('transform'))).toBe(0.5);
    opened.wrapper.unmount();
  });

  it('gives each end of a chosen arrow a 24 px target at any zoom; the anchors take no focus and keep their selectors', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-edge="prog>wait"]').trigger('click');
    const ends = () => opened.wrapper.findAll('[data-part="endpoint"]');
    expect(ends().map((end) => end.attributes('r'))).toEqual(['12', '12']);
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click');
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click'); // 0.5
    expect(ends().map((end) => end.attributes('r'))).toEqual(['24', '24']);
    expect(opened.wrapper.findAll('[data-part="anchor"]').every((anchor) => anchor.attributes('tabindex') === undefined)).toBe(true);
    expect(opened.wrapper.get('[data-part="anchors"]').attributes('aria-hidden')).toBe('true');
    expect((panelOf(opened.wrapper).get('[data-part="edge-from-anchor"] select').element as HTMLSelectElement).value).toBe('auto');
    opened.wrapper.unmount();
  });
});

describe('«Ajustar a la vista» (ADR-0099 §5)', () => {
  it('moves only the view: no status moves and nothing is saved', async () => {
    const opened = await open(undefined, [{ statusId: 'done', x: 4000, y: 3000 }]);
    await showCanvas(opened.wrapper);
    const svg = canvasOf(opened.wrapper).get('svg.canvas__svg').element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 500, x: 0, y: 0, width: 1000, height: 500, toJSON: () => ({}) });
    const places = () => opened.wrapper.findAll('g[data-status]').map((g) => [g.attributes('data-x'), g.attributes('data-y')]);
    const before = places();
    await opened.wrapper.get('[data-part="zoom-fit"]').trigger('click');
    expect(canvasOf(opened.wrapper).get('svg.canvas__svg > g').attributes('transform')).toMatch(/scale\(0\.5\)$/); // the floor of the zoom
    expect(places()).toEqual(before);
    expect(opened.calls.filter((call) => call.method === 'PUT')).toEqual([]);
    opened.wrapper.unmount();
  });

  it('never enlarges a small drawing past its natural size', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const svg = canvasOf(opened.wrapper).get('svg.canvas__svg').element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, right: 8000, bottom: 8000, x: 0, y: 0, width: 8000, height: 8000, toJSON: () => ({}) });
    await opened.wrapper.get('[data-part="zoom-in"]').trigger('click');
    await opened.wrapper.get('[data-part="zoom-fit"]').trigger('click');
    expect(canvasOf(opened.wrapper).get('svg.canvas__svg > g').attributes('transform')).toMatch(/scale\(1\)$/);
    opened.wrapper.unmount();
  });
});

describe('stepping the zoom after a fit (ADR-0099 §5)', () => {
  const scaleOf = (wrapper: Wrapper): string => /scale\(([\d.]+)\)/.exec(canvasOf(wrapper).get('svg.canvas__svg > g').attributes('transform') ?? '')?.[1] ?? '';
  /** Fits the drawing into a viewport that asks for about 0.73, a zoom between two steps. */
  async function fitOffGrid(opened: Opened): Promise<void> {
    const { bounds } = canvasLayout(statuses, opened.store.state.draft, opened.layout.state.positions);
    canvasOf(opened.wrapper).get('svg.canvas__svg').element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, width: bounds.width * 0.735, height: 8000, toJSON: () => ({}) });
    await opened.wrapper.get('[data-part="zoom-fit"]').trigger('click');
    expect(scaleOf(opened.wrapper)).toBe('0.73');
  }

  it('zooms in onto the steps again, so the buttons reach 100 %', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await fitOffGrid(opened);
    const reached: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      await opened.wrapper.get('[data-part="zoom-in"]').trigger('click');
      reached.push(scaleOf(opened.wrapper));
    }
    expect(reached).toEqual(['0.75', '1', '1.25']);
    expect(opened.wrapper.get('[data-part="zoom-value"]').text()).toBe('125 %');
    opened.wrapper.unmount();
  });

  it('zooms out onto the steps again, with the keys and the wheel as with the buttons', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await fitOffGrid(opened);
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('keydown', { key: '-' });
    expect(scaleOf(opened.wrapper)).toBe('0.5');
    await fitOffGrid(opened);
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('wheel', { deltaY: -100, ctrlKey: true });
    expect(scaleOf(opened.wrapper)).toBe('0.75');
    opened.wrapper.unmount();
  });
});

describe('«Añadir» (ADR-0099 §7)', () => {
  it('offers the same two actions from one menu, for the phone', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    expect(opened.wrapper.get('[data-part="canvas-add"]').text()).toBe(es.config.workflow.canvas.add);
    await opened.wrapper.get('[data-part="canvas-add"]').trigger('click');
    await flushPromises();
    await opened.wrapper.get('[data-part="add-menu-status"]').trigger('click');
    await flushPromises();
    expect(panelOf(opened.wrapper).attributes('data-mode')).toBe('new-status');
    await panelOf(opened.wrapper).trigger('keydown', { key: 'Escape' });
    await opened.wrapper.get('[data-part="canvas-add"]').trigger('click');
    await flushPromises();
    await opened.wrapper.get('[data-part="add-menu-step"]').trigger('click');
    await flushPromises();
    expect(panelOf(opened.wrapper).attributes('data-mode')).toBe('step');
    opened.wrapper.unmount();
  });
});

describe('the canvas and a version conflict', () => {
  it('closes the canvas for good when a conflict arrives, and opens it again only when asked', async () => {
    const opened = await open();
    const { wrapper, storeBehavior, published, store, calls } = opened;
    store.dropEdge('done', 'closed');
    await showCanvas(wrapper);
    published.unshift(version(2, [...v1.transitions, transition('closed', 'prog')]));
    storeBehavior.publishing = () => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
    await store.publish();
    await flushPromises();
    expect(store.state.conflict).toBeDefined();
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(false);
    const reads = calls.filter((call) => call.url.endsWith('/workflow-canvas')).length;
    await wrapper.get('[data-part="rebase"]').trigger('click');
    await flushPromises();
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(false);
    expect(calls.filter((call) => call.url.endsWith('/workflow-canvas'))).toHaveLength(reads);
    await showCanvas(wrapper);
    expect((wrapper.get('[data-part="canvas-modal"]').element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});

describe('moving a node at another zoom', () => {
  it('turns screen pixels into canvas units by the zoom, and saves whole units', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="zoom-in"]').trigger('click'); // 1.25
    const before = nodeOf(opened, 'wait');
    // The node is hit where it is drawn: canvas point × zoom on screen (pan 0).
    const at = { clientX: (before.x + 20) * 1.25, clientY: (before.y + 20) * 1.25 };
    await opened.wrapper.get('g[data-status="wait"]').trigger('pointerdown', { button: 0, ...at });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointermove', { clientX: at.clientX + 50, clientY: at.clientY + 33 });
    await canvasOf(opened.wrapper).get('svg.canvas__svg').trigger('pointerup', { button: 0, clientX: at.clientX + 50, clientY: at.clientY + 33 });
    await flushPromises();
    // 50 / 1.25 = 40; 33 / 1.25 = 26.4, saved as 26.
    expect(opened.calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ x: before.x + 40, y: before.y + 26 }]);
    opened.wrapper.unmount();
  });

  it('doubles a drag at zoom 0.5: 30 pixels on screen are 60 canvas units', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click');
    await opened.wrapper.get('[data-part="zoom-out"]').trigger('click'); // 0.5
    const before = nodeOf(opened, 'new');
    await dragNode(opened, 'new', 30, -15);
    expect(opened.calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ x: before.x + 60, y: before.y - 30 }]);
    opened.wrapper.unmount();
  });
});

describe('the keys and presses of a node', () => {
  it('opens the status panel with Space as with Enter', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-status="wait"]').trigger('keydown', { key: ' ' });
    expect(panelOf(opened.wrapper).attributes('data-mode')).toBe('status');
    opened.wrapper.unmount();
  });

  it('leaves Enter on the + of a node to the +: it opens a new step, not the status', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('g[data-status="wait"] [data-part="handle"]').trigger('keydown', { key: 'Enter' });
    expect(panelOf(opened.wrapper).attributes('data-mode')).toBe('step');
    opened.wrapper.unmount();
  });

  it('still moves the node with Alt and the arrows when its + has the focus', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    const before = nodeOf(opened, 'wait');
    await opened.wrapper.get('g[data-status="wait"] [data-part="handle"]').trigger('keydown', { key: 'ArrowDown', altKey: true });
    await flushPromises();
    expect(opened.calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ x: before.x, y: before.y + 20 }]);
    opened.wrapper.unmount();
  });

  it('does not open the status panel after a drag that moved the node', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await dragNode(opened, 'wait', 60, 0);
    expect(opened.wrapper.find('[data-part="panel"]').exists()).toBe(false);
    opened.wrapper.unmount();
  });
});

describe('two steps between the same statuses', () => {
  it('refuses a step whose ends another step of the draft already joins', async () => {
    const opened = await open();
    await showCanvas(opened.wrapper);
    await opened.wrapper.get('[data-part="new-step"]').trigger('click');
    const panel = panelOf(opened.wrapper);
    await panel.get('[data-part="origin"] select').setValue('wait');
    await panel.get('[data-part="target"] select').setValue('closed');
    opened.store.setEdge(edgeOf({ fromStatusId: 'wait', toStatusId: 'closed', minimumRole: 'SUPERVISOR' })); // added meanwhile, from the list
    await nextTick();
    await panel.get('form').trigger('submit');
    expect(panel.get('[data-part="endpoint-error"]').text()).toBe(es.config.workflow.canvas.stepExists);
    expect(opened.store.state.draft.find((edge) => edge.fromStatusId === 'wait' && edge.toStatusId === 'closed')?.minimumRole).toBe('SUPERVISOR');
    opened.wrapper.unmount();
  });
});
