// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { CustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { aField } from '../../../utils/__tests__/custom-field-fixtures';
import CustomFieldDialog from '../CustomFieldDialog.vue';

const copy = es.config.formFields;

function make(props: { field?: CustomField; error?: string; errorField?: string } = {}) {
  return mount(CustomFieldDialog, { props: { open: true, ...props }, attachTo: document.body });
}
type W = ReturnType<typeof make>;
const input = (wrapper: W, part: string) => wrapper.get(`[data-part="${part}"] input`);
const submit = async (wrapper: W) => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};

describe('the dialog of a custom field (ADR-0118 §2, §9)', () => {
  it('says what the customer does with each type and what each rule means, never an internal value', async () => {
    const wrapper = make();
    expect(wrapper.text()).toContain(copy.types.TEXT.sentence);
    expect(wrapper.get('[data-part="field-type"] select').findAll('option').map((o) => o.text())).toEqual(['Texto', 'Número', 'Fecha', 'Casilla', 'Lista de opciones']);
    await wrapper.get('[data-part="field-type"] select').setValue('DATE');
    expect(wrapper.text()).toContain(copy.types.DATE.sentence);
    await wrapper.get('[data-part="field-default-rule"] select').setValue('REQUIRED');
    expect(wrapper.text()).toContain(copy.rules.REQUIRED.sentence);
    expect(wrapper.text()).not.toMatch(/MANUAL|SUGGESTED|HOST/);
    wrapper.unmount();
  });

  it('proposes the key from the name until the administrator types one', async () => {
    const wrapper = make();
    await input(wrapper, 'field-label').setValue('Versión de la app');
    expect((input(wrapper, 'field-key').element as HTMLInputElement).value).toBe('versionDeLaApp');
    await input(wrapper, 'field-key').setValue('appVersion');
    await input(wrapper, 'field-label').setValue('Versión');
    expect((input(wrapper, 'field-key').element as HTMLInputElement).value).toBe('appVersion');
    wrapper.unmount();
  });

  it('sends a list with its options, each value proposed from its name', async () => {
    const wrapper = make();
    await input(wrapper, 'field-label').setValue('Plataforma');
    await wrapper.get('[data-part="field-type"] select').setValue('SELECT');
    await wrapper.get('[data-part="add-option"]').trigger('click');
    await wrapper.get('[data-part="add-option"]').trigger('click');
    const [first, , second] = wrapper.findAll('[data-part="option"] input');
    await first!.setValue('Web');
    await second!.setValue('App móvil');
    await submit(wrapper);
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ label: 'Plataforma', key: 'plataforma', type: 'SELECT', options: [{ label: 'Web', value: 'web' }, { label: 'App móvil', value: 'app-movil' }] });
    wrapper.unmount();
  });

  it('removes an option', async () => {
    const wrapper = make({ field: aField({ type: 'SELECT', label: 'Plataforma', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App' }] }) });
    await wrapper.findAll('[data-part="remove-option"]')[0]!.trigger('click');
    await submit(wrapper);
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ options: [{ value: 'app', label: 'App' }] });
    wrapper.unmount();
  });

  it('refuses a list without options and a malformed key before sending', async () => {
    const wrapper = make();
    await input(wrapper, 'field-label').setValue('Plataforma');
    await input(wrapper, 'field-key').setValue('1plataforma');
    await wrapper.get('[data-part="field-type"] select').setValue('SELECT');
    await submit(wrapper);
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.get('[data-part="options"]').text()).toContain(copy.problems.OPTIONS_EMPTY);
    expect(wrapper.get('[data-part="field-key"]').text()).toContain(copy.problems.KEY_FORMAT);
    wrapper.unmount();
  });

  it('says a key taken beside the key, and marks the input a refused field names', () => {
    const taken = make({ error: 'CUSTOM_FIELD_KEY_TAKEN' });
    expect(taken.get('[data-part="field-key"]').text()).toContain(es.errors.CUSTOM_FIELD_KEY_TAKEN);
    taken.unmount();
    const invalid = make({ error: 'INVALID_CUSTOM_FIELD_DATA', errorField: 'help' });
    expect(invalid.get('[data-part="field-help"]').text()).toContain(copy.problems.INVALID);
    expect(invalid.text()).toContain(es.errors.INVALID_CUSTOM_FIELD_DATA);
    invalid.unmount();
  });

  it('edits a field without offering its key or type again', () => {
    const wrapper = make({ field: aField({ key: 'appVersion', label: 'Versión', type: 'NUMBER' }) });
    expect(wrapper.find('[data-part="field-key"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="field-type"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="fixed"]').text()).toBe('Clave appVersion · Número. La clave y el tipo no cambian.');
    expect((input(wrapper, 'field-label').element as HTMLInputElement).value).toBe('Versión');
    wrapper.unmount();
  });

  it('reminds that no field is a place for personal data', () => {
    const wrapper = make();
    expect(wrapper.text()).toContain(copy.noPersonalData);
    wrapper.unmount();
  });

  // ADR-0118 §5: one condition, on a list of fixed options or a checkbox, that only raises the rule.
  describe('the condition of a field', () => {
    const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    const urgent = aField({ id: 'f4', key: 'urgent', label: 'Urgente', type: 'CHECKBOX' });

    it('says there is nothing to depend on without a list or a checkbox', () => {
      const wrapper = make();
      expect(wrapper.get('[data-part="no-controllers"]').text()).toBe(copy.condition.none);
      wrapper.unmount();
    });

    it('sends the controller, its values and the rule it raises to', async () => {
      const wrapper = mount(CustomFieldDialog, { props: { open: true, controllers: [platform, urgent] }, attachTo: document.body });
      await input(wrapper, 'field-label').setValue('Versión');
      await wrapper.get('[data-part="condition-on"] input').setValue(true);
      expect(wrapper.get('[data-part="condition-values"]').findAll('label').map((l) => l.text())).toEqual(['Web', 'App móvil']);
      await wrapper.get('[data-part="condition-controller"] select').setValue('f4');
      expect(wrapper.get('[data-part="condition-values"]').findAll('label').map((l) => l.text())).toEqual([copy.condition.ticked, copy.condition.notTicked]);
      await submit(wrapper);
      expect(wrapper.emitted('submit')).toBeUndefined();
      expect(wrapper.get('[data-part="condition-problem"]').text()).toBe(copy.problems.CONDITION_VALUES_EMPTY);
      await wrapper.get('[data-part="condition-values"] input').setValue(true);
      await wrapper.get('[data-part="condition-raise"] select').setValue('OPTIONAL');
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ condition: { fieldId: 'f4', values: ['true'], raiseTo: 'OPTIONAL' } });
      wrapper.unmount();
    });

    it('says why the API refused a condition', () => {
      const wrapper = mount(CustomFieldDialog, { props: { open: true, controllers: [platform], error: 'CUSTOM_FIELD_CONDITION_INVALID', errorReason: 'CYCLE' }, attachTo: document.body });
      expect(wrapper.get('[data-part="condition-problem"]').text()).toBe(copy.condition.reasons.CYCLE);
      wrapper.unmount();
    });
  });
});
