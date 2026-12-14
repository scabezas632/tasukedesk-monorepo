// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { toasts } from '../../../utils/toasts';
import WorkflowEditor from '../WorkflowEditor.vue';
import { SOLVED_CHECK, lookup, makeStore, refusal, statuses, teams, transition, v1, version, makeLayout, catalogueProps } from './fixtures';

async function open(published = [structuredClone(v1)]) {
  const made = makeStore(published);
  await made.store.load();
  const wrapper = mount(WorkflowEditor, { props: { store: made.store, statuses, teams, lookup, layout: makeLayout().layout, ...catalogueProps().props }, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } }, attachTo: document.body });
  return { ...made, wrapper };
}
type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];
const statusCard = (wrapper: Wrapper, id: string) => wrapper.get(`li[data-status="${id}"]`);
const edge = (wrapper: Wrapper, key: string) => wrapper.get(`li[data-edge="${key}"]`);
const dialogOf = (wrapper: Wrapper) => wrapper.get('dialog');
const publishButton = (wrapper: Wrapper) => wrapper.get('[data-part="publish"]');
afterEach(() => {
  document.body.innerHTML = '';
  toasts.value = [];
});

describe('the steps of the workflow, status by status', () => {
  it('lists the statuses by category with the steps that leave each one, the archived status hidden while nothing leaves it', async () => {
    const { wrapper } = await open();
    expect(wrapper.findAll('section[data-category] h2').map((h) => h.text())).toEqual(['Nuevo', 'Abierto', 'Esperando al cliente', 'Resuelto', 'Cerrado']);
    expect(wrapper.findAll('[data-part="status-name"]').map((n) => n.text())).toEqual(['Nuevo', 'En progreso', 'Esperando cliente', 'Resuelto', 'Cerrado']);
    expect(statusCard(wrapper, 'prog').findAll('[data-part="target"]').map((t) => t.text())).toEqual(['Hacia Esperando cliente', 'Hacia Resuelto']);
    expect(statusCard(wrapper, 'closed').text()).toContain(es.config.workflow.editor.noSteps);
    expect(wrapper.find('li[data-status="old"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says who can take each step and what must hold, and marks the status where a customer reopens a ticket', async () => {
    const { wrapper } = await open([version(1, [transition('new', 'prog', { conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: ['t1', 't2'] } }), transition('prog', 'done', SOLVED_CHECK)])]);
    const facts = edge(wrapper, 'new>prog').get('ul').text();
    expect(facts).toContain('Desde el rol Supervisor');
    expect(facts).toContain('Solo quien tiene el ticket asignado');
    expect(facts).toContain('Equipos: Infraestructura, Mesa de ayuda');
    expect(edge(wrapper, 'prog>done').text()).toContain(es.config.workflow.facts.NO_OPEN_ESCALATIONS);
    expect(statusCard(wrapper, 'prog').get('[data-part="reopen"]').text()).toBe('Reapertura');
    wrapper.unmount();
  });

  it('shows a status archived with a step still leaving it, so that step can be removed', async () => {
    const { wrapper } = await open([version(1, [transition('old', 'prog'), transition('prog', 'wait')])]);
    expect(statusCard(wrapper, 'old').text()).toContain(es.config.archived);
    expect(statusCard(wrapper, 'old').find('[data-part="add-step"]').exists()).toBe(false);
    expect(edge(wrapper, 'old>prog').find('[data-part="edit-step"]').exists()).toBe(false);
    await edge(wrapper, 'old>prog').get('[data-part="remove-step"]').trigger('click');
    expect(wrapper.find('li[data-status="old"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('changing the draft', () => {
  it('adds a step from a status to one it has no step to yet, marks it as new and counts it', async () => {
    const { wrapper, store } = await open();
    expect(wrapper.get('[data-part="changes"]').text()).toBe('Sin cambios');
    await statusCard(wrapper, 'prog').get('[data-part="add-step"]').trigger('click');
    const targets = dialogOf(wrapper).findAll('[data-part="target"] option').map((o) => o.attributes('value'));
    expect(targets).toEqual(['', 'new', 'closed']); // not itself, not the ones it already leads to, not the archived one
    await dialogOf(wrapper).get('[data-part="target"] select').setValue('closed');
    await dialogOf(wrapper).get('form').trigger('submit');
    expect(store.state.draft.some((e) => e.fromStatusId === 'prog' && e.toStatusId === 'closed')).toBe(true);
    expect(edge(wrapper, 'prog>closed').get('[data-part="marker"]').text()).toBe(es.config.workflow.editor.added);
    expect(wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar');
    expect(wrapper.get('[data-part="pending"]').text()).toContain('Se añade el paso de En progreso a Cerrado');
    expect((dialogOf(wrapper).element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('edits a step, marks it as modified and says what changed', async () => {
    const { wrapper } = await open();
    await edge(wrapper, 'new>prog').get('[data-part="edit-step"]').trigger('click');
    await dialogOf(wrapper).get('[data-part="role"] select').setValue('SUPERVISOR');
    await dialogOf(wrapper).get('form').trigger('submit');
    expect(edge(wrapper, 'new>prog').get('[data-part="marker"]').text()).toBe(es.config.workflow.editor.changed);
    expect(wrapper.get('[data-part="pending"]').text()).toContain('Cambia el paso de Nuevo a En progreso: rol mínimo');
    wrapper.unmount();
  });

  it('removes a step, says so, and goes back to the version with Discard', async () => {
    const { wrapper } = await open();
    await edge(wrapper, 'wait>prog').get('[data-part="remove-step"]').trigger('click');
    expect(wrapper.find('li[data-edge="wait>prog"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="pending"]').text()).toContain('Se quita el paso de Esperando cliente a En progreso');
    await wrapper.get('[data-part="discard"]').trigger('click');
    expect(wrapper.find('li[data-edge="wait>prog"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="pending"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels each action with the step it is about, for a screen reader', async () => {
    const { wrapper } = await open();
    expect(edge(wrapper, 'new>prog').get('[data-part="edit-step"]').attributes('aria-label')).toBe('Editar el paso de Nuevo a En progreso');
    expect(edge(wrapper, 'new>prog').get('[data-part="remove-step"]').attributes('aria-label')).toBe('Quitar el paso de Nuevo a En progreso');
    expect(statusCard(wrapper, 'new').get('[data-part="add-step"]').attributes('aria-label')).toBe('Añadir un paso desde Nuevo');
    wrapper.unmount();
  });
});

describe('what the API would refuse, said before publishing', () => {
  it('flags a way into a SOLVED status loaded without the validator, on the step and in the list, and does not publish it', async () => {
    // The form can no longer build such a step; a graph loaded from data can still hold one, and the API would refuse it.
    const { wrapper, calls } = await open([version(1, [transition('new', 'prog'), transition('prog', 'done')])]);
    await edge(wrapper, 'new>prog').get('[data-part="remove-step"]').trigger('click'); // any change makes something to publish
    expect(wrapper.get('[data-issue="SOLVED_NEEDS_VALIDATOR"]').text()).toBe('El paso de En progreso a Resuelto lleva a un estado Resuelto y debe exigir que no haya derivaciones abiertas.');
    expect(edge(wrapper, 'prog>done').get('[data-part="flagged"]').text()).toBe(es.config.workflow.editor.flagged);
    expect(publishButton(wrapper).attributes('aria-disabled')).toBe('true');
    expect(publishButton(wrapper).text()).toContain(es.config.workflow.editor.blockedReason);
    await publishButton(wrapper).trigger('click');
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    wrapper.unmount();
  });

  it('flags a workflow that no longer mentions the reopening status, and one with no steps', async () => {
    const { wrapper } = await open([version(1, [transition('new', 'prog')])]);
    await edge(wrapper, 'new>prog').get('[data-part="remove-step"]').trigger('click');
    expect(wrapper.get('[data-issue="EMPTY"]').text()).toBe(es.config.workflow.issue.EMPTY);
    wrapper.unmount();
    const other = await open([version(1, [transition('new', 'wait'), transition('wait', 'new')])]);
    expect(other.wrapper.get('[data-issue="REOPEN_NOT_REFERENCED"]').text()).toContain('Ningún paso sale de En progreso ni llega a él');
    other.wrapper.unmount();
  });

  it('has no problems list when the draft is sound, and publishing needs a change to publish', async () => {
    const { wrapper } = await open();
    expect(wrapper.find('[data-part="problems"]').exists()).toBe(false);
    expect((publishButton(wrapper).element as HTMLButtonElement).disabled).toBe(true);
    wrapper.unmount();
  });
});

describe('publishing', () => {
  async function edited() {
    const made = await open();
    await made.wrapper.get('li[data-edge="wait>prog"] [data-part="remove-step"]').trigger('click');
    await made.wrapper.get('li[data-status="wait"] [data-part="add-step"]').trigger('click');
    await made.wrapper.get('dialog [data-part="target"] select').setValue('prog');
    await made.wrapper.get('dialog [data-team="t1"] input').setValue(true);
    await made.wrapper.get('dialog form').trigger('submit');
    return made;
  }

  it('sends the complete graph with the version it was edited from, says so, and starts the next draft from the new version', async () => {
    const { wrapper, calls, store } = await edited();
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/workflow-versions'));
    expect(post?.body).toMatchObject({ basedOnVersion: 1 });
    expect((post?.body as { transitions: unknown[] }).transitions).toHaveLength(6);
    expect(post?.body).toMatchObject({ transitions: expect.arrayContaining([{ fromStatusId: 'wait', toStatusId: 'prog', conditions: { minimumRole: null, assigneeOnly: false, teamIds: ['t1'] }, validators: [] }]) });
    expect(toasts.value.map((toast) => toast.message)).toEqual(['Versión 2 del flujo publicada.']);
    expect(store.state.basedOn).toBe(2);
    expect(wrapper.get('[data-part="based-on"]').text()).toBe('Editas a partir de la versión 2');
    expect(wrapper.get('[data-part="changes"]').text()).toBe('Sin cambios');
    wrapper.unmount();
  });

  // ADR-0142 §3: after publishing, the pass of the tickets is offered in the same step when tickets remain on older versions.
  it('offers the pass of the tickets after publishing when tickets stay on older versions', async () => {
    const { wrapper, calls, store, migrations } = await edited();
    migrations.preview = () => ({ toVersion: 2, ticketCount: 5, statusesToMap: [{ statusId: 'old', category: 'OPEN', archived: true, ticketCount: 2 }], runningMigrationId: null, latestMigrationId: null });
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    expect(calls.some((c) => c.url.endsWith('/ticket-migrations/preview'))).toBe(true);
    expect(store.migration.state.open).toBe(true);
    expect(store.migration.state.version?.number).toBe(2);
    wrapper.unmount();
  });

  it('offers nothing when no ticket stays on an older version', async () => {
    const { wrapper, store } = await edited();
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    expect(store.migration.state.open).toBe(false);
    wrapper.unmount();
  });

  it('does not look for tickets to pass when the API refuses to publish', async () => {
    const { wrapper, behavior, calls } = await edited();
    behavior.publishing = () => Promise.reject(refusal(422, 'REOPEN_STATUS_NOT_REFERENCED'));
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    expect(calls.some((c) => c.url.includes('ticket-migrations'))).toBe(false);
    wrapper.unmount();
  });

  it('keeps the draft and says why in words when the API refuses a rule', async () => {
    const { wrapper, behavior } = await edited();
    behavior.publishing = () => Promise.reject(refusal(422, 'REOPEN_STATUS_NOT_REFERENCED'));
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="failure"]').text()).toBe(es.errors.REOPEN_STATUS_NOT_REFERENCED);
    expect(wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar'); // removing and adding the same two ends is one change
    expect(toasts.value).toEqual([]);
    wrapper.unmount();
  });

  it('shows the conflict in place of the list when someone else published first, and the rebase brings the draft back', async () => {
    const { wrapper, behavior, published } = await edited();
    published.unshift(version(2, [...v1.transitions, transition('closed', 'prog')]));
    behavior.publishing = () => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
    await publishButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="conflict"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="publish"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="failure"]').exists()).toBe(false); // the conflict says it; the refusal is not repeated as an alert
    await wrapper.get('[data-part="rebase"]').trigger('click');
    expect(wrapper.find('[data-part="conflict"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="based-on"]').text()).toBe('Editas a partir de la versión 2');
    expect(wrapper.get('[data-part="rebased"]').text()).toContain('Tus cambios están sobre la versión 2');
    expect(wrapper.find('li[data-edge="closed>prog"]').exists()).toBe(true); // theirs
    expect(wrapper.get('li[data-edge="wait>prog"]').text()).toContain('Mesa de ayuda'); // mine
    wrapper.unmount();
  });
});

// ADR-0144 §5: before publishing, the rules that would stop changing the status are said by name. It never blocks, and «Review and publish» of the canvas ends in this same button.
describe('the automation rules a new version would stop', () => {
  const RULE = { id: 'r1', name: 'Al crear con prioridad Urgente', statusIds: ['new', 'prog'] };
  const words = es.config.workflow.automationWarning;
  const published = (made: { calls: Array<{ url: string; method: string }> }) => made.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/workflow-versions'));
  const checks = (made: { calls: Array<{ url: string; method: string; body?: unknown }> }) => made.calls.filter((c) => c.url.endsWith('/automation-check'));
  const warning = (wrapper: Wrapper) => wrapper.get('[data-part="automation-warning"]').element.closest('dialog') as HTMLDialogElement;
  async function changed() {
    const made = await open();
    await edge(made.wrapper, 'wait>prog').get('[data-part="remove-step"]').trigger('click');
    return made;
  }
  const press = async (wrapper: Wrapper) => {
    await publishButton(wrapper).trigger('click');
    await flushPromises();
  };

  it('asks with the complete draft, and publishes at once when no rule would stop', async () => {
    const made = await changed();
    await press(made.wrapper);
    expect(checks(made)).toHaveLength(1);
    expect((checks(made)[0]?.body as { transitions: unknown[] }).transitions).toHaveLength(5);
    expect(published(made)).toHaveLength(1);
    expect(warning(made.wrapper).open).toBe(false);
    made.wrapper.unmount();
  });

  it('names each rule, with a link in a new tab and the statuses it stops from, and publishes anyway when asked', async () => {
    const made = await changed();
    made.behavior.checking = () => ({ items: [RULE] });
    await press(made.wrapper);
    expect(warning(made.wrapper).open).toBe(true);
    expect(published(made)).toEqual([]);
    const item = made.wrapper.get('[data-part="automation-warning"] li');
    expect(item.get('a').text()).toContain(RULE.name);
    expect(item.get('a').attributes()).toMatchObject({ href: '/product/automations?product=p&rule=r1', target: '_blank', rel: 'noopener noreferrer' });
    expect(item.text()).toContain('Nuevo, En progreso');
    expect(warning(made.wrapper).textContent).toContain(words.publishAnyway);
    made.wrapper.get('[data-part="automation-warning"]').element.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(warning(made.wrapper).open).toBe(false);
    expect(published(made)).toHaveLength(1);
    expect(made.store.state.basedOn).toBe(2);
    made.wrapper.unmount();
  });

  it('goes back to the draft, whole, and asks again the next time', async () => {
    const made = await changed();
    made.behavior.checking = () => ({ items: [RULE] });
    await press(made.wrapper);
    warning(made.wrapper).querySelector<HTMLElement>('[data-part="cancel"]')?.click();
    await flushPromises();
    expect(warning(made.wrapper).open).toBe(false);
    expect(published(made)).toEqual([]);
    expect(made.wrapper.get('[data-part="changes"]').text()).toBe('1 cambio sin publicar');
    await press(made.wrapper);
    expect(checks(made)).toHaveLength(2);
    expect(warning(made.wrapper).open).toBe(true);
    made.wrapper.unmount();
  });

  it('says that it could not check, and still publishes when asked', async () => {
    const made = await changed();
    made.behavior.checking = () => Promise.reject(new Error('offline'));
    await press(made.wrapper);
    expect(warning(made.wrapper).textContent).toContain(words.failedText);
    expect(published(made)).toEqual([]);
    made.wrapper.get('[data-part="automation-warning"]').element.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(published(made)).toHaveLength(1);
    made.wrapper.unmount();
  });

  it('checks again a draft edited while the check was on its way: what is published is what was checked', async () => {
    const made = await changed();
    let answer: (value: unknown) => void = () => undefined;
    made.behavior.checking = () => new Promise((resolve) => (answer = resolve));
    await press(made.wrapper);
    expect(publishButton(made.wrapper).attributes('aria-busy')).toBe('true');
    await edge(made.wrapper, 'done>closed').get('[data-part="remove-step"]').trigger('click');
    made.behavior.checking = () => ({ items: [] });
    answer({ items: [] });
    await flushPromises();
    expect(checks(made).map((c) => (c.body as { transitions: unknown[] }).transitions.length)).toEqual([5, 4]);
    expect((published(made)[0] as unknown as { body: { transitions: unknown[] } }).body.transitions).toHaveLength(4);
    made.wrapper.unmount();
  });

  it.each([
    ['the draft was discarded', (wrapper: Wrapper): Promise<void> => wrapper.get('[data-part="discard"]').trigger('click')],
    ['the editor is gone', (wrapper: Wrapper): Promise<void> => Promise.resolve(wrapper.unmount())],
  ])('publishes nothing when %s before the check answers', async (_label, leave) => {
    const made = await changed();
    let answer: (value: unknown) => void = () => undefined;
    made.behavior.checking = () => new Promise((resolve) => (answer = resolve));
    await press(made.wrapper);
    await leave(made.wrapper);
    answer({ items: [] });
    await flushPromises();
    expect(published(made)).toEqual([]);
  });

  it('says it too after reviewing from the canvas, which never publishes', async () => {
    const made = await changed();
    made.behavior.checking = () => ({ items: [RULE] });
    await made.wrapper.get('[data-part="open-canvas"]').trigger('click');
    await flushPromises();
    await made.wrapper.get('[data-part="review"]').trigger('click');
    await flushPromises();
    expect(checks(made)).toEqual([]);
    await press(made.wrapper);
    expect(warning(made.wrapper).open).toBe(true);
    expect(published(made)).toEqual([]);
    made.wrapper.unmount();
  });
});
