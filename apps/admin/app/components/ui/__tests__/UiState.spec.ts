// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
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
});
