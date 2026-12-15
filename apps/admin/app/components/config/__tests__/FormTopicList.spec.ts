// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Topic } from '@tasuke/sdk';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormTopicList from '../FormTopicList.vue';

const topic = (id: string, name: string, parentTopicId: string | null, depth: number, archived = false): Topic => ({ id, productId: 'p', name, parentTopicId, depth, archived });
const topics: Topic[] = [
  topic('tech', 'Errores de la app', null, 1),
  topic('tech-app', 'Inicio de sesión', 'tech', 2),
  topic('tech-app-pin', 'Código PIN', 'tech-app', 3),
  topic('billing', 'Facturación', null, 1),
  topic('old', 'Antiguo', null, 1, true),
];
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma' });
const catalog = aCatalog([project, platform], [
  { topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' },
  { topicId: 'tech', fieldId: 'f2', rule: 'HIDDEN' },
  { topicId: 'tech-app', fieldId: 'f2', rule: 'OPTIONAL' },
]);

const mountList = (props: { selected?: string | null; topics?: Topic[] } = {}) =>
  mount(FormTopicList, { props: { catalog, topics: props.topics ?? topics, selected: props.selected ?? null }, attachTo: document.body });
type W = ReturnType<typeof mountList>;
const item = (wrapper: W, id: string) => wrapper.get(`[data-part="form-topic"][data-topic="${id}"]`);
const shown = (wrapper: W) => wrapper.findAll('[data-part="form-topic"]').map((b) => b.attributes('data-topic'));
const press = async (wrapper: W, id: string, key: string) => {
  (item(wrapper, id).element as HTMLElement).focus();
  await item(wrapper, id).trigger('keydown', { key });
};
const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute('data-topic');

describe('the topic tree of the «Formulario» page (ADR-0152 §6)', () => {
  it('pins «Formulario base» on top, apart, and lists the roots of the active topics closed', () => {
    const wrapper = mountList();
    expect(shown(wrapper)).toEqual(['', 'tech', 'billing']);
    expect(item(wrapper, '').text()).toContain('Formulario base');
    expect(wrapper.find('[data-part="topic-base-separator"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('is a tree: levels, expanded only on the topics with subtopics, and the selected one', () => {
    const wrapper = mountList({ selected: 'tech' });
    expect(wrapper.find('[role="tree"]').exists()).toBe(true);
    expect(wrapper.findAll('[role="treeitem"]')).toHaveLength(4);
    expect(item(wrapper, 'tech').attributes('aria-level')).toBe('1');
    expect(item(wrapper, 'tech-app').attributes('aria-level')).toBe('2');
    expect(item(wrapper, 'tech').attributes('aria-expanded')).toBe('true');
    expect(item(wrapper, 'tech-app').attributes('aria-expanded')).toBe('false');
    expect(item(wrapper, 'billing').attributes('aria-expanded')).toBeUndefined();
    expect(item(wrapper, 'tech').attributes('aria-selected')).toBe('true');
    expect(item(wrapper, 'billing').attributes('aria-selected')).toBe('false');
    wrapper.unmount();
  });

  it('opens the branch of the selected topic on load', () => {
    const wrapper = mountList({ selected: 'tech-app-pin' });
    expect(shown(wrapper)).toEqual(['', 'tech', 'tech-app', 'tech-app-pin', 'billing']);
    expect(item(wrapper, 'tech-app').attributes('aria-expanded')).toBe('true');
    wrapper.unmount();
  });

  it('shows «visibles / obligatorios» once per line, with the legend once and the full summary for screen readers', () => {
    const wrapper = mountList();
    expect(wrapper.findAll('[data-part="topic-counts-legend"]').map((e) => e.text())).toEqual(['Visibles / Oblig.']);
    expect(item(wrapper, 'tech').get('[data-part="topic-counts"]').text()).toBe('1 / 1');
    expect(item(wrapper, 'tech').get('[data-part="topic-counts"]').attributes('aria-hidden')).toBe('true');
    expect(item(wrapper, 'tech').get('[data-part="topic-summary"]').text()).toBe('Visibles: 1 · Obligatorios: 1');
    expect(item(wrapper, '').get('[data-part="topic-counts"]').text()).toBe('2 / 0');
    wrapper.unmount();
  });

  it('marks the topics that fix rules of their own, says how many, and explains the mark once', () => {
    const wrapper = mountList({ selected: 'tech' });
    expect(item(wrapper, 'tech').get('[data-part="topic-own"]').text()).toBe('2 reglas propias');
    expect(item(wrapper, 'tech-app').get('[data-part="topic-own"]').text()).toBe('1 regla propia');
    expect(item(wrapper, 'billing').find('[data-part="topic-own"]').exists()).toBe(false);
    expect(item(wrapper, '').find('[data-part="topic-own"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="topic-own-legend"]').text()).toBe('Tiene reglas propias');
    wrapper.unmount();
  });

  it('no longer says anything about e-mail per topic', () => {
    const wrapper = mountList();
    expect(wrapper.find('[data-part="topic-unasked"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('chooses a topic on click, and choosing a parent opens its branch', async () => {
    const wrapper = mountList();
    await item(wrapper, 'tech').trigger('click');
    expect(wrapper.emitted('select')).toEqual([['tech']]);
    expect(shown(wrapper)).toEqual(['', 'tech', 'tech-app', 'billing']);
    await item(wrapper, '').trigger('click');
    expect(wrapper.emitted('select')?.[1]).toEqual([null]);
    wrapper.unmount();
  });

  it('opens and closes a branch with its chevron, naming how many subtopics it has, without choosing it', async () => {
    const wrapper = mountList();
    expect(item(wrapper, 'tech').text()).toContain('(1)');
    const chevron = wrapper.get('[data-part="topic-toggle"][data-topic="tech"]');
    expect(chevron.attributes('aria-label')).toBe('Abrir «Errores de la app»');
    await chevron.trigger('click');
    expect(shown(wrapper)).toContain('tech-app');
    expect(chevron.attributes('aria-label')).toBe('Cerrar «Errores de la app»');
    await chevron.trigger('click');
    expect(shown(wrapper)).not.toContain('tech-app');
    expect(wrapper.emitted('select')).toBeUndefined();
    expect(wrapper.find('[data-part="topic-toggle"][data-topic="billing"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the branch of a topic chosen from outside', async () => {
    const wrapper = mountList();
    await wrapper.setProps({ selected: 'tech-app' });
    expect(shown(wrapper)).toEqual(['', 'tech', 'tech-app', 'tech-app-pin', 'billing']);
    wrapper.unmount();
  });

  describe('search', () => {
    const many: Topic[] = [
      topic('billing', 'Facturación', null, 1),
      topic('billing-pay', 'Estados de pago', 'billing', 2),
      ...Array.from({ length: 9 }, (_, i) => topic(`t${i}`, `Tema ${i}`, null, 1)),
    ];

    it('is offered from eleven topics only', () => {
      expect(mountList({ topics: many.slice(0, 10) }).find('[data-part="topic-search"]').exists()).toBe(false);
      expect(mountList({ topics: many }).find('[data-part="topic-search"]').exists()).toBe(true);
    });

    it('filters by name ignoring accents and case, keeps the topics above a match and opens their branches', async () => {
      const wrapper = mountList({ topics: many });
      expect(shown(wrapper)).not.toContain('billing-pay');
      const search = wrapper.get('[data-part="topic-search"]');
      await search.setValue('PAGO');
      expect(shown(wrapper)).toEqual(['billing', 'billing-pay']);
      expect(item(wrapper, 'billing').attributes('aria-expanded')).toBe('true');
      await search.setValue('facturacion');
      expect(shown(wrapper)).toEqual(['billing']);
      await search.setValue('formulario');
      expect(shown(wrapper)).toEqual(['']);
      await search.setValue('');
      expect(shown(wrapper)).toHaveLength(11);
      wrapper.unmount();
    });

    it('says so when no topic matches', async () => {
      const wrapper = mountList({ topics: many });
      await wrapper.get('[data-part="topic-search"]').setValue('zzz');
      expect(shown(wrapper)).toEqual([]);
      expect(wrapper.get('[data-part="no-topic-match"]').text()).toBe('Ningún tema coincide con «zzz».');
      wrapper.unmount();
    });
  });

  describe('keyboard', () => {
    it('is a single Tab stop: the selected topic, or the first one in sight', async () => {
      const wrapper = mountList({ selected: 'tech-app' });
      const stops = (w: W) => w.findAll('[role="treeitem"]').filter((b) => b.attributes('tabindex') === '0').map((b) => b.attributes('data-topic'));
      expect(stops(wrapper)).toEqual(['tech-app']);
      await wrapper.setProps({ selected: null });
      expect(stops(wrapper)).toEqual(['']);
      await wrapper.setProps({ selected: 'ghost' });
      expect(stops(wrapper)).toEqual(['']);
      wrapper.unmount();
    });

    it('moves with the arrows, Home and End through the topics in sight', async () => {
      const wrapper = mountList({ selected: 'tech' });
      await press(wrapper, '', 'ArrowDown');
      expect(focused()).toBe('tech');
      await press(wrapper, 'tech', 'ArrowDown');
      expect(focused()).toBe('tech-app');
      await press(wrapper, 'tech-app', 'ArrowUp');
      expect(focused()).toBe('tech');
      await press(wrapper, 'tech', 'End');
      expect(focused()).toBe('billing');
      await press(wrapper, 'billing', 'Home');
      expect(focused()).toBe('');
      await press(wrapper, '', 'ArrowUp');
      expect(focused()).toBe('');
      wrapper.unmount();
    });

    it('opens a branch with ArrowRight, then goes into its first subtopic', async () => {
      const wrapper = mountList();
      await press(wrapper, 'tech', 'ArrowRight');
      expect(shown(wrapper)).toContain('tech-app');
      expect(focused()).toBe('tech');
      await press(wrapper, 'tech', 'ArrowRight');
      expect(focused()).toBe('tech-app');
      await press(wrapper, 'billing', 'ArrowRight');
      expect(focused()).toBe('billing');
      wrapper.unmount();
    });

    it('closes a branch with ArrowLeft, and from a closed or leaf topic goes to its parent', async () => {
      const wrapper = mountList({ selected: 'tech-app-pin' });
      await press(wrapper, 'tech-app-pin', 'ArrowLeft');
      expect(focused()).toBe('tech-app');
      await press(wrapper, 'tech-app', 'ArrowLeft');
      expect(shown(wrapper)).not.toContain('tech-app-pin');
      expect(focused()).toBe('tech-app');
      await press(wrapper, 'tech-app', 'ArrowLeft');
      expect(focused()).toBe('tech');
      await press(wrapper, 'billing', 'ArrowLeft');
      expect(focused()).toBe('billing');
      wrapper.unmount();
    });

    it('does not swallow keys it does not use, and Tab never leaves a stop on the chevrons', () => {
      const wrapper = mountList();
      const event = new KeyboardEvent('keydown', { key: 'a', cancelable: true, bubbles: true });
      item(wrapper, 'tech').element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(wrapper.get('[data-part="topic-toggle"]').attributes('tabindex')).toBe('-1');
      wrapper.unmount();
    });
  });
});
