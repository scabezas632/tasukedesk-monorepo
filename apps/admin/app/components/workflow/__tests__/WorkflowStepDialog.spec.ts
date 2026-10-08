// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { edgeOf } from '../../../utils/workflow-editor';
import type { Edge } from '../../../utils/workflow-editor';
import WorkflowStepDialog from '../WorkflowStepDialog.vue';
import { statuses, teams } from './fixtures';

const from = statuses[1]!; // En progreso
const targets = statuses.filter((status) => !status.archived && status.id !== from.id);

function open(props: { edge?: Edge; targets?: typeof targets; teamList?: typeof teams } = {}) {
  return mount(WorkflowStepDialog, { props: { open: true, from, edge: props.edge, targets: props.targets ?? targets, statuses, teams: props.teamList ?? teams }, attachTo: document.body });
}
type Wrapper = ReturnType<typeof open>;
const save = async (wrapper: Wrapper): Promise<Edge | undefined> => {
  await wrapper.get('form').trigger('submit');
  return (wrapper.emitted('save')?.[0] as [Edge] | undefined)?.[0];
};

describe('adding a step', () => {
  it('chooses among the statuses it can lead to, with their category, and asks for one before saving', async () => {
    const wrapper = open();
    expect(wrapper.findAll('[data-part="target"] option').map((o) => o.text())).toEqual([es.config.workflow.step.targetChoose, 'Nuevo (Nuevo)', 'Esperando cliente (Esperando al cliente)', 'Resuelto (Resuelto)', 'Cerrado (Cerrado)']);
    expect(await save(wrapper)).toBeUndefined();
    expect(wrapper.get('[data-part="target-error"]').text()).toBe(es.config.workflow.step.targetRequired);
    wrapper.unmount();
  });

  it('builds an open step by default: any agent, no team, no validator', async () => {
    const wrapper = open();
    await wrapper.get('[data-part="target"] select').setValue('wait');
    expect(await save(wrapper)).toEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
    wrapper.unmount();
  });

  it('builds a step with a minimum role, only the assignee, some teams and the validator', async () => {
    const wrapper = open();
    await wrapper.get('[data-part="target"] select').setValue('wait');
    await wrapper.get('[data-part="role"] select').setValue('SUPERVISOR');
    await wrapper.get('[data-part="assignee-only"] input').setValue(true);
    await wrapper.get('[data-team="t2"] input').setValue(true);
    await wrapper.get('[data-team="t1"] input').setValue(true);
    await wrapper.get('[data-part="validator"] input').setValue(true);
    expect(await save(wrapper)).toEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: ['t1', 't2'], validators: ['NO_OPEN_ESCALATIONS'] }));
    wrapper.unmount();
  });

  it('lists the teams by level, and unchecking one takes it out', async () => {
    const wrapper = open();
    expect(wrapper.findAll('[data-team]').map((team) => team.text())).toEqual(['Mesa de ayuda (nivel 1)', 'Infraestructura (nivel 2)']);
    await wrapper.get('[data-part="target"] select').setValue('wait');
    await wrapper.get('[data-team="t1"] input').setValue(true);
    await wrapper.get('[data-team="t1"] input').setValue(false);
    expect((await save(wrapper))?.teamIds).toEqual([]);
    wrapper.unmount();
  });

  it('forces the validator when the step leads to a SOLVED status: checked, disabled, and saved with it', async () => {
    const wrapper = open();
    await wrapper.get('[data-part="target"] select').setValue('done');
    const box = wrapper.get('[data-part="validator"] input');
    expect((box.element as HTMLInputElement).checked).toBe(true);
    expect((box.element as HTMLInputElement).disabled).toBe(true);
    expect(wrapper.get('[data-part="validator-note"]').text()).toBe(es.config.workflow.step.validatorRequired);
    await box.trigger('change'); // a disabled box cannot be unticked, whatever the event says
    expect((await save(wrapper))?.validators).toEqual(['NO_OPEN_ESCALATIONS']);
    wrapper.unmount();
  });

  it('frees the validator again when the target is not a SOLVED status', async () => {
    const wrapper = open();
    await wrapper.get('[data-part="target"] select').setValue('done');
    await wrapper.get('[data-part="target"] select').setValue('wait');
    const box = wrapper.get('[data-part="validator"] input');
    expect((box.element as HTMLInputElement).disabled).toBe(false);
    expect((box.element as HTMLInputElement).checked).toBe(false);
    wrapper.unmount();
  });

  it('leaves the validator unchecked for any other target, with its explanation', async () => {
    const wrapper = open();
    await wrapper.get('[data-part="target"] select').setValue('closed');
    expect((wrapper.get('[data-part="validator"] input').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-part="validator-note"]').text()).toBe(es.config.workflow.step.validatorHint);
    wrapper.unmount();
  });

  it('says there is nowhere left to go, and saves nothing, when the origin has a step to every status', () => {
    const wrapper = open({ targets: [] });
    expect(wrapper.get('[data-part="no-targets"]').text()).toBe(es.config.workflow.step.targetNone);
    expect((wrapper.get('[data-part="submit"]').element as HTMLButtonElement).disabled).toBe(true);
    wrapper.unmount();
  });

  it('says there are no teams when the product has none, and still builds the step', async () => {
    const wrapper = open({ teamList: [] });
    expect(wrapper.text()).toContain(es.config.workflow.step.teamsNone);
    await wrapper.get('[data-part="target"] select').setValue('wait');
    expect(await save(wrapper)).toBeDefined();
    wrapper.unmount();
  });
});

describe('editing a step', () => {
  const existing = edgeOf({ fromStatusId: 'prog', toStatusId: 'done', minimumRole: 'AGENT', assigneeOnly: true, teamIds: ['t2'], validators: ['NO_OPEN_ESCALATIONS'] });

  it('starts from what the step says, keeps its target and offers no way to change it', () => {
    const wrapper = open({ edge: existing });
    expect(wrapper.find('[data-part="target"]').exists()).toBe(false);
    expect((wrapper.get('[data-part="role"] select').element as HTMLSelectElement).value).toBe('AGENT');
    expect((wrapper.get('[data-part="assignee-only"] input').element as HTMLInputElement).checked).toBe(true);
    expect((wrapper.get('[data-team="t2"] input').element as HTMLInputElement).checked).toBe(true);
    expect((wrapper.get('[data-team="t1"] input').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('dialog').text()).toContain('Paso de En progreso a Resuelto');
    wrapper.unmount();
  });

  it('saves the changes over the same two ends', async () => {
    const wrapper = open({ edge: existing });
    await wrapper.get('[data-part="role"] select').setValue('');
    await wrapper.get('[data-team="t2"] input').setValue(false);
    expect(await save(wrapper)).toEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'done', assigneeOnly: true, validators: ['NO_OPEN_ESCALATIONS'] }));
    wrapper.unmount();
  });

  it('forces the validator on a step into a SOLVED status that was loaded without it', async () => {
    const wrapper = open({ edge: edgeOf({ fromStatusId: 'prog', toStatusId: 'done' }) });
    const box = wrapper.get('[data-part="validator"] input').element as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect((await save(wrapper))?.validators).toEqual(['NO_OPEN_ESCALATIONS']);
    wrapper.unmount();
  });

  it('does not carry what was typed into the next time it is opened', async () => {
    const wrapper = open({ edge: existing });
    await wrapper.get('[data-part="role"] select').setValue('PRODUCT_ADMIN');
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true, edge: undefined });
    expect((wrapper.get('[data-part="role"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });
});
