// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiOptionCards from '../UiOptionCards.vue';

const options = [
  { value: 'comfortable', label: 'Cómoda', hint: 'Filas de 44 px' },
  { value: 'compact', label: 'Compacta', hint: 'Filas de 36 px' },
];
const mountCards = (modelValue = 'comfortable') =>
  mount(UiOptionCards, { props: { legend: 'Densidad de la bandeja', name: 'density', modelValue, options }, slots: { preview: '<span class="sample">{{ params.option.value }}</span>' } });

describe('the option cards of a visual preference', () => {
  it('is a fieldset named by its legend, one real radio per card inside its label', () => {
    const wrapper = mountCards();
    expect(wrapper.get('fieldset legend').text()).toBe('Densidad de la bandeja');
    const radios = wrapper.findAll('label input[type="radio"]');
    expect(radios.map((radio) => radio.attributes('name'))).toEqual(['density', 'density']);
    expect(radios.map((radio) => (radio.element as HTMLInputElement).checked)).toEqual([true, false]);
  });

  it('names each radio by its label and describes it with its hint', () => {
    const wrapper = mountCards();
    const [first] = wrapper.findAll('input[type="radio"]');
    const hint = wrapper.get(`#${first?.attributes('aria-describedby') ?? 'none'}`);
    expect(hint.text()).toBe('Filas de 44 px');
    expect(first?.element.closest('label')?.textContent).toContain('Cómoda');
  });

  it('marks the chosen card and says the choice when another is picked', async () => {
    const wrapper = mountCards();
    expect(wrapper.findAll('[data-part="option-card"]').map((card) => card.attributes('data-selected'))).toEqual(['true', 'false']);
    await wrapper.findAll('input[type="radio"]')[1]?.setValue(true);
    expect(wrapper.emitted('update:modelValue')).toEqual([['compact']]);
  });

  it('draws each card’s preview, hidden from assistive technology', () => {
    const previews = mountCards().findAll('[data-part="option-preview"]');
    expect(previews.map((preview) => preview.text())).toEqual(['comfortable', 'compact']);
    expect(previews.every((preview) => preview.attributes('aria-hidden') === 'true')).toBe(true);
  });
});

// «Dar un rol»: a short list of choices, each with its line, some led by an icon, with nothing to preview.
describe('stacked option cards', () => {
  it('draw no preview box without one, and lead the words with what the caller draws, hidden from assistive technology', () => {
    const wrapper = mount(UiOptionCards, { props: { legend: 'Aplicación', name: 'application', modelValue: 'comfortable', options, stacked: true }, slots: { lead: '<i class="icon">{{ params.option.value }}</i>' } });
    expect(wrapper.find('[data-part="option-preview"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="option-lead"]').map((lead) => [lead.text(), lead.attributes('aria-hidden')])).toEqual([['comfortable', 'true'], ['compact', 'true']]);
    expect(wrapper.get('fieldset').classes()).toContain('options--stacked');
    expect(mountCards().find('[data-part="option-lead"]').exists()).toBe(false);
  });
});
