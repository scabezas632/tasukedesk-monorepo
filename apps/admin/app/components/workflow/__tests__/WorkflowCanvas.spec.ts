// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { canvasLayout } from '../../../utils/workflow-canvas';
import { edgeOf } from '../../../utils/workflow-editor';
import WorkflowEditor from '../WorkflowEditor.vue';
import { lookup, makeStore, statuses, teams, transition, v1, version } from './fixtures';

async function open(published = [structuredClone(v1)]) {
  const made = makeStore(published);
  await made.store.load();
  const wrapper = mount(WorkflowEditor, { props: { store: made.store, statuses, teams, lookup }, attachTo: document.body });
  return { ...made, wrapper };
}
type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];
const showCanvas = async (wrapper: Wrapper) => wrapper.get('[data-view="canvas"]').trigger('click');
const canvasOf = (wrapper: Wrapper) => wrapper.get('[data-part="canvas"]');
const panelOf = (wrapper: Wrapper) => wrapper.get('[data-part="panel"]');
/** Draws an arrow from the + of one status to the middle of another, as a pointer would. */
async function drawArrow(wrapper: Wrapper, store: Awaited<ReturnType<typeof open>>['store'], from: string, to: string): Promise<void> {
  const target = canvasLayout(statuses, store.state.draft).nodes.find((node) => node.statusId === to)!;
  const source = canvasLayout(statuses, store.state.draft).nodes.find((node) => node.statusId === from)!;
  await wrapper.get(`g[data-status="${from}"] [data-part="handle"]`).trigger('pointerdown', { button: 0, clientX: source.x + source.width - 14, clientY: source.y + source.height / 2 });
  await wrapper.get('svg').trigger('pointerup', { button: 0, clientX: target.x + target.width / 2, clientY: target.y + target.height / 2 });
}
afterEach(() => {
  document.body.innerHTML = '';
});

describe('choosing the view of the editor', () => {
  it('opens on the list, with the canvas one press away', async () => {
    const { wrapper } = await open();
    expect(wrapper.get('[data-view="list"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-view="canvas"]').attributes('aria-pressed')).toBe('false');
    expect(wrapper.find('[data-part="canvas"]').exists()).toBe(false);
    expect(wrapper.find('li[data-status="prog"]').exists()).toBe(true);
    await showCanvas(wrapper);
    expect(wrapper.get('[data-view="canvas"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('li[data-status="prog"]').exists()).toBe(false);
    expect(canvasOf(wrapper).get('svg').attributes('aria-label')).toBe(es.config.workflow.canvas.name);
    wrapper.unmount();
  });

  it('keeps the unpublished draft when switching from one view to the other', async () => {
    const { wrapper } = await open();
    await wrapper.get('li[data-edge="new>prog"] [data-part="remove-step"]').trigger('click');
    await showCanvas(wrapper);
    expect(wrapper.find('g[data-edge="new>prog"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar');
    await wrapper.get('[data-view="list"]').trigger('click');
    expect(wrapper.find('li[data-edge="new>prog"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the canvas', () => {
  it('draws every active status in the column of its category, and the archived one only while a step leaves it', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    expect(wrapper.findAll('g[data-column] text').map((title) => title.text())).toEqual(['Nuevo', 'Abierto', 'Esperando al cliente', 'En pausa', 'Resuelto', 'Cerrado']);
    expect(wrapper.findAll('g[data-status]').map((node) => [node.attributes('data-status'), node.attributes('data-column-index')])).toEqual([
      ['new', '0'],
      ['prog', '1'],
      ['wait', '2'],
      ['done', '4'],
      ['closed', '5'],
    ]);
    wrapper.unmount();

    const archived = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
    await showCanvas(archived.wrapper);
    expect(archived.wrapper.get('g[data-status="old"]').text()).toContain(es.config.archived);
    expect(archived.wrapper.find('g[data-status="old"] [data-part="handle"]').exists()).toBe(false);
    archived.wrapper.unmount();
  });

  it('draws one arrow per step of the draft, each a named button labelled with what it asks or where it leads', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const arrows = wrapper.findAll('g[data-edge]');
    expect(arrows.map((arrow) => arrow.attributes('data-edge')).sort()).toEqual(['done>closed', 'done>prog', 'new>prog', 'prog>done', 'prog>wait', 'wait>prog']);
    const solved = wrapper.get('g[data-edge="prog>done"]');
    expect(solved.attributes('role')).toBe('button');
    expect(solved.attributes('tabindex')).toBe('0');
    expect(solved.attributes('aria-label')).toBe('Paso de En progreso a Resuelto');
    expect(solved.get('[data-part="edge-label"]').text()).toBe(es.config.workflow.canvas.validator);
    expect(wrapper.get('g[data-edge="new>prog"] [data-part="edge-label"]').text()).toBe('En progreso');
    wrapper.unmount();
  });

  it('opens the side panel for a new step when an arrow is drawn from one status to another, with that target chosen', async () => {
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    await drawArrow(wrapper, store, 'prog', 'closed');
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
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    await drawArrow(wrapper, store, 'prog', 'wait');
    expect(panelOf(wrapper).get('h2').text()).toBe('Paso de En progreso a Esperando cliente');
    await panelOf(wrapper).get('[data-part="close-panel"]').trigger('click');
    const prog = canvasLayout(statuses, store.state.draft).nodes.find((node) => node.statusId === 'prog')!;
    await wrapper.get('g[data-status="prog"] [data-part="handle"]').trigger('pointerdown', { button: 0, clientX: prog.x + prog.width - 14, clientY: prog.y + prog.height / 2 });
    await wrapper.get('svg').trigger('pointerup', { button: 0, clientX: 1, clientY: 1 }); // far from any status
    expect(wrapper.find('[data-part="panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('forces the open-escalations validator on a new step into a SOLVED status, exactly as the list does', async () => {
    const { wrapper, store } = await open([version(1, [transition('new', 'prog'), transition('prog', 'wait'), transition('wait', 'prog')])]);
    await showCanvas(wrapper);
    await drawArrow(wrapper, store, 'wait', 'done');
    const box = panelOf(wrapper).get('[data-part="validator"] input').element as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect(panelOf(wrapper).get('[data-part="validator-note"]').text()).toBe(es.config.workflow.step.validatorRequired);
    await panelOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft).toContainEqual(edgeOf({ fromStatusId: 'wait', toStatusId: 'done', validators: ['NO_OPEN_ESCALATIONS'] }));
    wrapper.unmount();
  });

  it('flags a step into a SOLVED status loaded without the validator, and the panel saves it with it', async () => {
    const { wrapper, store } = await open([version(1, [transition('new', 'prog'), transition('prog', 'done')])]);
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
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    await wrapper.get('g[data-edge="new>prog"]').trigger('click');
    expect(wrapper.get('g[data-edge="new>prog"]').attributes('aria-pressed')).toBe('true');
    expect(panelOf(wrapper).find('[data-part="target"]').exists()).toBe(false);
    await panelOf(wrapper).get('[data-part="assignee-only"] input').setValue(true);
    await panelOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft.find((edge) => edge.fromStatusId === 'new' && edge.toStatusId === 'prog')?.assigneeOnly).toBe(true);
    expect(wrapper.get('g[data-edge="new>prog"] [data-part="edge-label"]').text()).toBe(es.config.workflow.canvas.assignee);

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
    const { wrapper, store } = await open([version(1, [transition('new', 'prog'), transition('prog', 'old')])]);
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
    const group = () => wrapper.get('svg > g');
    await wrapper.get('[data-part="zoom-in"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(1.25)');
    for (let i = 0; i < 6; i += 1) await wrapper.get('[data-part="zoom-out"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(0.5)');
    expect((wrapper.get('[data-part="zoom-out"]').element as HTMLButtonElement).disabled).toBe(true);
    await wrapper.get('[data-part="zoom-reset"]').trigger('click');
    expect(group().attributes('transform')).toBe('translate(0 0) scale(1)');
    expect(localStorage.length).toBe(0);
    wrapper.unmount();
  });
});

describe('pressing the + of a status with a pointer', () => {
  it('opens the panel to choose the target when the + is pressed and released without moving, with no click event at all', async () => {
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    const node = canvasLayout(statuses, store.state.draft).nodes.find((n) => n.statusId === 'closed')!;
    const at = { clientX: node.x + node.width - 14, clientY: node.y + node.height / 2 };
    await wrapper.get('g[data-status="closed"] [data-part="handle"]').trigger('pointerdown', { button: 0, ...at });
    await wrapper.get('svg').trigger('pointerup', { button: 0, ...at });
    expect(panelOf(wrapper).get('h2').text()).toBe('Nuevo paso desde Cerrado');
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('opens the panel to choose the target when a short drag ends back on the same status', async () => {
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    const node = canvasLayout(statuses, store.state.draft).nodes.find((n) => n.statusId === 'closed')!;
    await wrapper.get('g[data-status="closed"] [data-part="handle"]').trigger('pointerdown', { button: 0, clientX: node.x + node.width - 14, clientY: node.y + 10 });
    await wrapper.get('svg').trigger('pointermove', { clientX: node.x + 20, clientY: node.y + 30 });
    await wrapper.get('svg').trigger('pointerup', { button: 0, clientX: node.x + 20, clientY: node.y + 30 });
    expect((panelOf(wrapper).get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('does not open the panel twice when the browser also sends the click of that press', async () => {
    const { wrapper, store } = await open();
    await showCanvas(wrapper);
    const node = canvasLayout(statuses, store.state.draft).nodes.find((n) => n.statusId === 'closed')!;
    const at = { clientX: node.x + node.width - 14, clientY: node.y + node.height / 2 };
    const handle = wrapper.get('g[data-status="closed"] [data-part="handle"]');
    await handle.trigger('pointerdown', { button: 0, ...at });
    await wrapper.get('svg').trigger('pointerup', { button: 0, ...at });
    await panelOf(wrapper).get('[data-part="role"] select').setValue('SUPERVISOR');
    await handle.trigger('click', { detail: 1 });
    expect((panelOf(wrapper).get('[data-part="role"] select').element as HTMLSelectElement).value).toBe('SUPERVISOR');
    wrapper.unmount();
  });
});

describe('the side panel follows the draft', () => {
  it('closes the panel of a step that leaves the draft from elsewhere', async () => {
    const { wrapper, store } = await open();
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
    const { wrapper, store } = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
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
  const transformOf = (wrapper: Wrapper) => wrapper.get('svg > g').attributes('transform');

  it('pans by dragging the empty background', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    await wrapper.get('[data-part="background"]').trigger('pointerdown', { button: 0, clientX: 10, clientY: 10 });
    await wrapper.get('svg').trigger('pointermove', { clientX: 60, clientY: 30 });
    await wrapper.get('svg').trigger('pointerup', { button: 0, clientX: 60, clientY: 30 });
    expect(transformOf(wrapper)).toBe('translate(50 20) scale(1)');
    await wrapper.get('svg').trigger('pointermove', { clientX: 200, clientY: 200 });
    expect(transformOf(wrapper)).toBe('translate(50 20) scale(1)'); // the drag ended with the release
    wrapper.unmount();
  });

  it('pans with the arrow keys and zooms with + and − while the canvas has focus', async () => {
    const { wrapper } = await open();
    await showCanvas(wrapper);
    const svg = wrapper.get('svg');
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
    await wrapper.get('svg').trigger('wheel', { deltaY: -100 });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    await wrapper.get('svg').trigger('wheel', { deltaY: -100, ctrlKey: true });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1.25)');
    await wrapper.get('svg').trigger('wheel', { deltaY: 100, metaKey: true });
    expect(transformOf(wrapper)).toBe('translate(0 0) scale(1)');
    wrapper.unmount();
  });
});
