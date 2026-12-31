// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { usePanelTasu } from '../../../composables/usePanelTasu';
import UiState from '../UiState.vue';

describe('the state panel', () => {
  it('announces loading politely', () => {
    const wrapper = mount(UiState, { props: { kind: 'loading', title: 'Cargando tickets' } });
    expect(wrapper.attributes('role')).toBe('status');
    expect(wrapper.text()).toContain('Cargando tickets');
  });

  it('explains an empty list and offers the next step', () => {
    const wrapper = mount(UiState, { props: { kind: 'empty', title: 'Nada por atender', description: 'No hay tickets abiertos.' }, slots: { actions: '<button>Limpiar filtros</button>' } });
    expect(wrapper.text()).toContain('No hay tickets abiertos.');
    expect(wrapper.get('button').text()).toBe('Limpiar filtros');
  });

  it('says what went wrong in the words of the error code, as an alert', () => {
    const wrapper = mount(UiState, { props: { kind: 'error', code: 'TICKET_NOT_FOUND' } });
    expect(wrapper.attributes('role')).toBe('alert');
    expect(wrapper.text()).toContain('El ticket no existe o no tienes acceso a él.');
  });

  it('never repeats a code it has no words for', () => {
    const wrapper = mount(UiState, { props: { kind: 'error', code: 'SOMETHING_NEW' } });
    expect(wrapper.text()).toContain('Algo salió mal. Inténtalo de nuevo.');
    expect(wrapper.text()).not.toContain('SOMETHING_NEW');
  });

  it('shows Tasu as decoration beside the words of a key moment, on a large stage when a page names its pose', () => {
    const wrapper = mount(UiState, { props: { kind: 'empty', title: 'Bandeja al día', description: 'Nada por atender.', pose: 'inbox-zero' } });
    const art = wrapper.get('[data-part="tasu"]');
    expect(art.attributes('src')).toBe('/brand/tasu-inbox-zero.webp');
    expect(art.attributes('alt')).toBe('');
    expect(wrapper.text()).toContain('Bandeja al día');
    expect(wrapper.classes()).toContain('state--stage'); // an empty page with Tasu is a centered stage: Tasu large, the message under it
    expect(art.attributes('style')).toContain('12rem');
  });

  it('draws an empty state as a white card with Tasu resting by default, smaller than a stage', () => {
    const wrapper = mount(UiState, { props: { kind: 'empty', title: 'Aún no hay equipos' } });
    expect(wrapper.classes()).toContain('state--card');
    expect(wrapper.classes()).not.toContain('state--stage');
    const art = wrapper.get('[data-part="tasu"]');
    expect(art.attributes('src')).toBe('/brand/tasu-resting.webp');
    expect(art.attributes('alt')).toBe(''); // decorative: the title beside it is the message
    expect(art.attributes('style')).toContain('7.5rem');
  });

  it('keeps a compact empty state plain, with no card and no Tasu, for a cell or a short list', () => {
    const wrapper = mount(UiState, { props: { kind: 'empty', title: 'Sin estados', compact: true } });
    expect(wrapper.classes()).not.toContain('state--card');
    expect(wrapper.find('[data-part="tasu"]').exists()).toBe(false);
  });

  it('never puts Tasu or the card on loading unless asked', () => {
    const wrapper = mount(UiState, { props: { kind: 'loading', title: 'Cargando' } });
    expect(wrapper.classes()).not.toContain('state--card');
    expect(wrapper.find('[data-part="tasu"]').exists()).toBe(false);
  });
});

/** ADR-0190: at the moments a page names, Tasu adds a line of its category under the message, which stays whole. */
describe('what Tasu adds to an empty state', () => {
  const { wear } = usePanelTasu();
  afterEach(() => wear('general'));
  const lineOf = (props: Partial<InstanceType<typeof UiState>['$props']>) =>
    mount(UiState, { props: { kind: 'empty', title: 'Ningún ticket coincide', description: 'Prueba con otros filtros.', pose: 'searching', ...props } });

  it('says its line after the title and the sentence, in the words of the category', () => {
    wear('construction');
    const wrapper = lineOf({ moment: 'noResults' });
    expect(wrapper.get('[data-part="tasu-line"]').text()).toBe(es.tasu.construction.says.noResults.first);
    expect(wrapper.findAll('.state__body p').map((line) => line.text())).toEqual(['Ningún ticket coincide', 'Prueba con otros filtros.', es.tasu.construction.says.noResults.first]);
  });

  it('says nothing dressed as General, and speaks as soon as the category changes', async () => {
    const wrapper = lineOf({ moment: 'noResults' });
    expect(wrapper.find('[data-part="tasu-line"]').exists()).toBe(false);
    wear('construction');
    await nextTick();
    expect(wrapper.find('[data-part="tasu-line"]').exists()).toBe(true);
  });

  it('says nothing where the page names no moment, such as a screen the agent may not use', () => {
    wear('construction');
    expect(lineOf({}).find('[data-part="tasu-line"]').exists()).toBe(false);
  });

  it('never jokes about an error, a wait or a compact state, even if a moment is named', () => {
    wear('construction');
    for (const props of [{ kind: 'error', code: 'UNKNOWN' }, { kind: 'loading' }, { compact: true }] as const) {
      expect(lineOf({ moment: 'noResults', ...props }).find('[data-part="tasu-line"]').exists(), JSON.stringify(props)).toBe(false);
    }
  });
});
