// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import LanguageTabs from '../LanguageTabs.vue';

/** ADR-0172 §3: an editor goes from one language to the other with the same names and flags the customer chooses with. */
describe('LanguageTabs', () => {
  const render = (props: Partial<InstanceType<typeof LanguageTabs>['$props']> = {}) => mount(LanguageTabs, { props: { modelValue: 'es', original: 'es', ...props } });
  const tabs = (wrapper: ReturnType<typeof render>) => wrapper.findAll('[role="tab"]');

  it('offers each language by its own name, beside a flag that says nothing by itself', () => {
    const wrapper = render();
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe(es.dojo.languages.label);
    expect(tabs(wrapper).map((tab) => tab.text())).toEqual([`Español${es.dojo.languages.original}`, 'English']);
    expect(wrapper.findAll('[role="tab"] [lang]').map((name) => name.attributes('lang'))).toEqual(['es', 'en']);
    expect(wrapper.findAll('svg.flag').map((flag) => flag.attributes('aria-hidden'))).toEqual(['true', 'true']);
  });

  it('puts the original one first, whichever it is, and says how far the other one is', () => {
    const wrapper = render({ original: 'en', marks: { es: { text: 'Por actualizar', warns: true } } });
    expect(tabs(wrapper).map((tab) => tab.text())).toEqual([`English${es.dojo.languages.original}`, 'EspañolPor actualizar']);
    expect(wrapper.find('[data-mark="es"]').classes()).toContain('language__mark--warns');
  });

  it('says of the original one what is left to do there, instead of what it is', () => {
    expect(tabs(render({ marks: { es: { text: 'Cambios sin guardar' } } })).map((tab) => tab.text())).toEqual(['EspañolCambios sin guardar', 'English']);
  });

  it('asks for the one that was chosen, with the keyboard too', async () => {
    const wrapper = render();
    await tabs(wrapper)[1]?.trigger('click');
    await tabs(wrapper)[0]?.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['en'], ['en']]);
  });
});
