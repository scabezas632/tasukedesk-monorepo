// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormContextBlock from '../FormContextBlock.vue';

const copy = es.config.formFields;
const appVersion = aField({ id: 'c1', key: 'appVersion', label: 'Versión de la app', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
const plan = aField({ id: 'c2', key: 'plan', label: 'Plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
const project = aField({ id: 'h1', key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST' });
const make = (fields = [appVersion, plan, project]) => mount(FormContextBlock, { props: { catalog: aCatalog(fields) }, attachTo: document.body });

// ADR-0118 §9: «Contexto», the CONTEXT fields apart, with their trust and the code to pass them.
describe('the «Contexto» block of the «Formulario» page', () => {
  it('lists the context fields with where their value comes from, in words', () => {
    const wrapper = make();
    expect(wrapper.get('h2').text()).toBe(copy.context.title);
    const rows = wrapper.findAll('[data-part="context-field"]');
    expect(rows.map((row) => row.attributes('data-key'))).toEqual(['appVersion', 'plan']);
    expect(rows[0]!.get('[data-part="context-trust"]').text()).toBe(copy.trusts.PAGE.name);
    expect(rows[1]!.text()).toContain(copy.trusts.TOKEN.sentence);
    expect(wrapper.text()).not.toMatch(/\bPAGE\b|\bTOKEN\b|\bHOST\b|CONTEXT/);
    wrapper.unmount();
  });

  // ADR-0120 §5 «Unificar»: a context field being unified is read only until the task ends.
  it('shows a context field being unified as read only', () => {
    const wrapper = make([aField({ ...plan, unifyingInto: 'o1' })]);
    const row = wrapper.get('[data-key="plan"]');
    expect(row.get('[data-part="unifying"]').text()).toBe(copy.unifying);
    expect(row.get('[data-part="edit"]').attributes('disabled')).toBeDefined();
    expect(row.find('[data-part="archive"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('asks to edit or archive a context field', async () => {
    const wrapper = make();
    await wrapper.get('[data-key="plan"] [data-part="edit"]').trigger('click');
    await wrapper.get('[data-key="plan"] [data-part="archive"]').trigger('click');
    expect(wrapper.emitted('edit')?.[0]?.[0]).toMatchObject({ id: 'c2' });
    expect(wrapper.emitted('archive')?.[0]?.[0]).toMatchObject({ id: 'c2' });
    wrapper.unmount();
  });

  it('shows the code for each way the product sends what it knows, and only those it uses', () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="example-page"]').text()).toContain(`context='{"appVersion":"..."}'`);
    expect(wrapper.get('[data-part="example-page"]').text()).toContain(`setContext({ appVersion: '...' })`);
    expect(wrapper.get('[data-part="example-token"]').text()).toContain('"tasuke_context"');
    expect(wrapper.get('[data-part="example-host"]').text()).toContain('"tasuke_fields"');
    expect(wrapper.get('[data-part="example-preselect"]').text()).toContain(`field-values='{"projectId":"prj_123"}'`);
    const only = make([plan]);
    expect(only.find('[data-part="example-page"]').exists()).toBe(false);
    expect(only.find('[data-part="example-host"]').exists()).toBe(false);
    only.unmount();
    wrapper.unmount();
  });

  it('teaches what context is when there is none', () => {
    const wrapper = make([aField()]);
    expect(wrapper.get('[data-part="context-empty"]').text()).toBe(copy.context.empty);
    expect(wrapper.find('[data-part="context-examples"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
