// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import EditorFrame from '../EditorFrame.vue';

/** DESIGN.md, «An editor of Dojo»: the frame only places what it is given. */
describe('the frame of an editor of Dojo', () => {
  it('puts the bar first, then what is written, and at its side the rest', () => {
    const wrapper = mount(EditorFrame, { slots: { lead: '<a data-part="lead">Rutas</a>', status: '<span data-part="status">ok</span>', actions: '<button>Guardar</button>', alert: '<p data-part="alert">mal</p>', default: '<p data-part="page">texto</p>', side: '<p data-part="side">lado</p>' } });
    const parts = wrapper.findAll('[data-part="lead"], [data-part="status"], button, [data-part="alert"], [data-part="page"], [data-part="side"]').map((node) => node.text());
    expect(parts).toEqual(['Rutas', 'ok', 'Guardar', 'mal', 'texto', 'lado']);
    // What takes the focus is kept clear of the bar by this mark.
    expect(wrapper.find('[data-editor-frame]').exists()).toBe(true);
  });

  it('keeps no side and no actions it was not given', () => {
    const wrapper = mount(EditorFrame, { slots: { default: '<p>texto</p>' } });
    expect(wrapper.find('[data-part="editor-side"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="editor-actions"]').exists()).toBe(false);
  });

  it('shows only the page or only the side when it is told to, keeping both', () => {
    const frame = (only?: 'page' | 'side') => mount(EditorFrame, { props: { only }, slots: { default: '<p>texto</p>', side: '<p>lado</p>' }, attachTo: document.body });
    const seen = (only?: 'page' | 'side') => {
      const wrapper = frame(only);
      const shown = ['editor-page', 'editor-side'].map((part) => wrapper.get(`[data-part="${part}"]`).isVisible());
      wrapper.unmount();
      return shown;
    };
    expect([seen(), seen('page'), seen('side')]).toEqual([[true, true], [true, false], [false, true]]);
  });
});
