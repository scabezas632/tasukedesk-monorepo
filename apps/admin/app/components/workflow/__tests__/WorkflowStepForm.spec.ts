// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import { edgeOf } from '../../../utils/workflow-editor';
import type { Edge } from '../../../utils/workflow-editor';
import WorkflowStepForm from '../WorkflowStepForm.vue';
import { statuses, teams } from './fixtures';

const from = statuses[1]!; // En progreso
const targets = statuses.filter((status) => !status.archived && status.id !== from.id);

function mountForm(props: { edge?: Edge; initialTarget?: string } = {}) {
  return mount(WorkflowStepForm, { props: { from, edge: props.edge, targets, statuses, teams, initialTarget: props.initialTarget } });
}
type Wrapper = ReturnType<typeof mountForm>;
const submit = (wrapper: Wrapper): Edge | undefined => {
  (wrapper.vm as unknown as { submit: () => void }).submit();
  return (wrapper.emitted('save')?.[0] as [Edge] | undefined)?.[0];
};

describe('the shared step form', () => {
  it('starts a new step on the target it is given, and builds it when submitted', () => {
    const wrapper = mountForm({ initialTarget: 'wait' });
    expect((wrapper.get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('wait');
    expect(submit(wrapper)).toEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }));
  });

  it('forces the validator when the given target is a SOLVED status', () => {
    const wrapper = mountForm({ initialTarget: 'done' });
    const box = wrapper.get('[data-part="validator"] input').element as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    expect(submit(wrapper)?.validators).toEqual(['NO_OPEN_ESCALATIONS']);
  });

  it('ignores a given target the origin cannot lead to, and asks for one', async () => {
    const wrapper = mountForm({ initialTarget: 'old' });
    expect((wrapper.get('[data-part="target"] select').element as HTMLSelectElement).value).toBe('');
    expect(submit(wrapper)).toBeUndefined();
    await nextTick();
    expect(wrapper.find('[data-part="target-error"]').exists()).toBe(true);
  });

  it('edits a step over its own two ends, whatever target it is given', () => {
    const wrapper = mountForm({ edge: edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', minimumRole: 'AGENT' }), initialTarget: 'closed' });
    expect(wrapper.find('[data-part="target"]').exists()).toBe(false);
    expect(submit(wrapper)).toEqual(edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', minimumRole: 'AGENT' }));
  });
});
