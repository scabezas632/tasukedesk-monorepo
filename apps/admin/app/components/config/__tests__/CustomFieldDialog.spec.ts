// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { CustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { aField } from '../../../utils/__tests__/custom-field-fixtures';
import CustomFieldDialog from '../CustomFieldDialog.vue';

const copy = es.config.formFields;

function make(props: { field?: CustomField; error?: string; errorField?: string; audience?: 'product' | 'organization'; shared?: boolean; controllers?: readonly CustomField[] } = {}) {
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
    expect(wrapper.get('[data-part="field-type"] select').findAll('option').map((o) => o.text())).toEqual(['Texto', 'Número', 'Fecha', 'Casilla', 'Lista de opciones', 'Selección múltiple', 'Archivo']);
    await wrapper.get('[data-part="field-type"] select').setValue('DATE');
    expect(wrapper.text()).toContain(copy.types.DATE.sentence);
    await wrapper.get('[data-part="field-default-rule"] select').setValue('REQUIRED');
    expect(wrapper.text()).toContain(copy.rules.REQUIRED.sentence);
    expect(wrapper.text()).not.toMatch(/MANUAL|SUGGESTED|CONTEXT|HOST|STATIC|PAGE|TOKEN/);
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

  it('sends a «Selección múltiple» with its options, and offers site options for it (Q8)', async () => {
    const wrapper = make();
    await input(wrapper, 'field-label').setValue('Módulos');
    await wrapper.get('[data-part="field-type"] select').setValue('MULTI_SELECT');
    expect(wrapper.text()).toContain(copy.types.MULTI_SELECT.sentence);
    await wrapper.get('[data-part="add-option"]').trigger('click');
    await wrapper.findAll('[data-part="option"] input')[0]!.setValue('Planos');
    await submit(wrapper);
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ label: 'Módulos', key: 'modulos', type: 'MULTI_SELECT', options: [{ label: 'Planos', value: 'planos' }] });
    wrapper.unmount();
  });

  // ADR-0143 §1, §2, §12: a field of files is filled by the customer only, takes a count and the kinds it accepts, and always sends both.
  describe('a field of files', () => {
    const pick = async (wrapper: W) => {
      await input(wrapper, 'field-label').setValue('Capturas');
      await wrapper.get('[data-part="field-type"] select').setValue('FILE');
    };

    it('says what the customer does and asks only the count and the kinds, with no fill, options or source', async () => {
      const wrapper = make();
      await pick(wrapper);
      expect(wrapper.text()).toContain(copy.types.FILE.sentence);
      for (const part of ['field-fill', 'field-source', 'field-trust', 'options']) expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
      const count = wrapper.get('[data-part="field-max-files"] input');
      expect((count.element as HTMLInputElement).value).toBe('1');
      expect(wrapper.get('[data-part="field-max-files"] label').text()).toBe(copy.file.count);
      const group = wrapper.get('fieldset[data-part="field-accepts"]');
      expect(group.get('legend').text()).toBe(copy.file.accepts);
      expect(group.findAll('label').map((label) => label.text())).toEqual(Object.values(copy.file.categories));
      expect(group.text()).toContain(copy.file.acceptsHint);
      expect(group.attributes('aria-describedby')).toBe(group.get('[data-part="accepts-hint"]').attributes('id'));
      expect(wrapper.text()).not.toMatch(/\bFILE\b|maxFiles|IMAGE|SPREADSHEET/);
      wrapper.unmount();
    });

    it('sends the count and the checked kinds, one file of any type when nothing is changed', async () => {
      const wrapper = make();
      await pick(wrapper);
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ key: 'capturas', type: 'FILE', fill: 'MANUAL', source: 'STATIC', maxFiles: 1, accepts: [] });
      await input(wrapper, 'field-max-files').setValue('3');
      const boxes = wrapper.findAll('[data-part="field-accepts"] input[type="checkbox"]');
      await boxes[1]!.setValue(true);
      await boxes[0]!.setValue(true);
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[1]?.[0]).toMatchObject({ maxFiles: 3, accepts: ['IMAGE', 'PDF'] });
      wrapper.unmount();
    });

    it('refuses a count outside 1 to 10 beside its input', async () => {
      const wrapper = make();
      await pick(wrapper);
      await input(wrapper, 'field-max-files').setValue('11');
      await submit(wrapper);
      expect(wrapper.emitted('submit')).toBeUndefined();
      expect(wrapper.get('[data-part="field-max-files"]').text()).toContain(copy.problems.INVALID_COUNT);
      wrapper.unmount();
    });

    it('keeps the count and the kinds of an existing field when it is edited, and sends them', async () => {
      const wrapper = make({ field: aField({ type: 'FILE', label: 'Capturas', maxFiles: 4, accepts: ['PDF', 'VIDEO'] }) });
      expect((input(wrapper, 'field-max-files').element as HTMLInputElement).value).toBe('4');
      expect(wrapper.findAll('[data-part="field-accepts"] input[type="checkbox"]').map((box) => (box.element as HTMLInputElement).checked)).toEqual([false, true, false, false, false, true, false]);
      expect(wrapper.get('[data-part="fixed"]').text()).toContain(copy.types.FILE.name);
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ type: 'FILE', maxFiles: 4, accepts: ['PDF', 'VIDEO'] });
      wrapper.unmount();
    });

    it('says the sentence of a field of the organization used by a product, read-only, and keeps asking nothing else of it', () => {
      const wrapper = make({ field: aField({ type: 'FILE', label: 'Capturas', maxFiles: 3, accepts: ['IMAGE', 'PDF'], scope: 'ORGANIZATION' }), shared: true });
      expect(wrapper.get('[data-part="shared"]').text()).toContain('El cliente adjunta hasta 3 imágenes o PDF.');
      expect(wrapper.find('[data-part="field-max-files"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="field-accepts"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('may have a condition, and asks no fill for the other types still', async () => {
      const wrapper = make({ controllers: [aField({ id: 'c', type: 'SELECT', options: [{ value: 'a', label: 'A' }] })] });
      await pick(wrapper);
      expect(wrapper.find('[data-part="condition-on"]').exists()).toBe(true);
      await wrapper.get('[data-part="field-type"] select').setValue('TEXT');
      expect(wrapper.find('[data-part="field-fill"]').exists()).toBe(true);
      expect(wrapper.find('[data-part="field-max-files"]').exists()).toBe(false);
      wrapper.unmount();
    });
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
    expect(wrapper.get('[data-part="fixed"]').text()).toBe('Clave appVersion · Número · Manual. Nada de esto cambia después de crear el campo.');
    expect((input(wrapper, 'field-label').element as HTMLInputElement).value).toBe('Versión');
    wrapper.unmount();
  });

  it('reminds that no field is a place for personal data', () => {
    const wrapper = make();
    expect(wrapper.text()).toContain(copy.noPersonalData);
    wrapper.unmount();
  });

  // ADR-0118 §2, §7, §8: who fills the field, where a list's options come from and how a context value arrives, only in the combinations the catalog takes.
  describe('the kind of a field', () => {
    const choices = (wrapper: W, part: string) => wrapper.get(`[data-part="${part}"] select`).findAll('option').map((o) => o.text());

    it('offers context only for a text, a number or a list, and says what each fill means', async () => {
      const wrapper = make();
      expect(choices(wrapper, 'field-fill')).toEqual([copy.fills.MANUAL.name, copy.fills.SUGGESTED.name, copy.fills.CONTEXT.name]);
      expect(wrapper.text()).toContain(copy.fills.MANUAL.sentence);
      await wrapper.get('[data-part="field-fill"] select').setValue('SUGGESTED');
      expect(wrapper.text()).toContain(copy.fills.SUGGESTED.sentence);
      await wrapper.get('[data-part="field-type"] select').setValue('DATE');
      expect(choices(wrapper, 'field-fill')).toEqual([copy.fills.MANUAL.name, copy.fills.SUGGESTED.name]);
      wrapper.unmount();
    });

    it('asks a context field where its value comes from, and nothing the customer would see', async () => {
      const wrapper = make();
      await input(wrapper, 'field-label').setValue('Plan');
      await wrapper.get('[data-part="field-fill"] select').setValue('CONTEXT');
      expect(choices(wrapper, 'field-trust')).toEqual([copy.trusts.PAGE.name, copy.trusts.TOKEN.name]);
      expect(wrapper.text()).toContain(copy.trusts.PAGE.sentence);
      for (const part of ['field-default-rule', 'condition-on', 'field-visible', 'field-help']) expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
      await wrapper.get('[data-part="field-trust"] select').setValue('TOKEN');
      expect(wrapper.text()).toContain(copy.trusts.TOKEN.sentence);
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
      wrapper.unmount();
    });

    it('takes a list of site options without fixed options', async () => {
      const wrapper = make();
      await input(wrapper, 'field-label').setValue('Obra');
      expect(wrapper.find('[data-part="field-source"]').exists()).toBe(false);
      await wrapper.get('[data-part="field-type"] select').setValue('SELECT');
      expect(choices(wrapper, 'field-source')).toEqual([copy.sources.STATIC.name, copy.sources.HOST.name]);
      await wrapper.get('[data-part="field-source"] select').setValue('HOST');
      expect(wrapper.find('[data-part="options"]').exists()).toBe(false);
      expect(wrapper.text()).toContain(copy.sources.HOST.sentence);
      await submit(wrapper);
      expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ key: 'obra', type: 'SELECT', fill: 'MANUAL', source: 'HOST', options: [] });
      wrapper.unmount();
    });

    it('shows the kind of an existing field read-only: it never changes', () => {
      const host = make({ field: aField({ key: 'projectId', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' }) });
      for (const part of ['field-fill', 'field-source', 'field-trust']) expect(host.find(`[data-part="${part}"]`).exists()).toBe(false);
      expect(host.get('[data-part="fixed"]').text()).toBe('Clave projectId · Lista de opciones · Sugerido · Del sitio. Nada de esto cambia después de crear el campo.');
      expect(host.find('[data-part="options"]').exists()).toBe(false);
      host.unmount();
      const plan = make({ field: aField({ key: 'plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false }) });
      expect(plan.get('[data-part="fixed"]').text()).toBe('Clave plan · Texto · Contexto · Token firmado. Nada de esto cambia después de crear el campo.');
      expect(plan.find('[data-part="field-visible"]').exists()).toBe(false);
      plan.unmount();
    });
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

  // ADR-0120 §3: a field of the organization is its kind and its shared part; the rule, the condition, who sees it and the integrations are each product's.
  describe('a field of the organization', () => {
    const PRODUCT_PARTS = ['field-default-rule', 'condition', 'field-visible', 'field-shared'];

    it('asks the kind and the shared part only, never what each product decides', async () => {
      const product = make();
      for (const part of PRODUCT_PARTS) expect(product.find(`[data-part="${part}"]`).exists(), part).toBe(true);
      product.unmount();
      const wrapper = make({ audience: 'organization' });
      for (const part of ['field-label', 'field-key', 'field-type', 'field-fill', 'field-help']) expect(wrapper.find(`[data-part="${part}"]`).exists(), part).toBe(true);
      for (const part of PRODUCT_PARTS) expect(wrapper.find(`[data-part="${part}"]`).exists(), part).toBe(false);
      await input(wrapper, 'field-label').setValue('Plan');
      await submit(wrapper);
      const emitted = wrapper.emitted('submit')?.[0]?.[0];
      expect(emitted).toMatchObject({ label: 'Plan', key: 'plan', type: 'TEXT' });
      // The draft keeps the product parts at their defaults, untouched: the organization's request (organizationAddRequestOf) drops them, so none may carry a choice.
      expect(emitted).toMatchObject({ defaultRule: 'OPTIONAL', condition: null, visibleToCustomer: true, sharedWithIntegrations: false });
      wrapper.unmount();
    });

    it('says a key the organization already has beside the key', () => {
      const wrapper = make({ audience: 'organization', error: 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN' });
      expect(wrapper.get('[data-part="field-key"]').text()).toContain(es.errors.ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN);
      wrapper.unmount();
    });
  });
});
