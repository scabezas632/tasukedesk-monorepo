// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EditorFrame from '../EditorFrame.vue';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** DESIGN.md, «An editor of Dojo»: the frame only places what it is given. */
describe('the frame of an editor of Dojo', () => {
  it('puts the bar first, then what is written, and at its side the rest', () => {
    const wrapper = mount(EditorFrame, { slots: { lead: '<a data-part="lead">Cursos</a>', status: '<span data-part="status">ok</span>', actions: '<button>Guardar</button>', alert: '<p data-part="alert">mal</p>', default: '<p data-part="page">texto</p>', side: '<p data-part="side">lado</p>' } });
    const parts = wrapper.findAll('[data-part="lead"], [data-part="status"], button, [data-part="alert"], [data-part="page"], [data-part="side"]').map((node) => node.text());
    expect(parts).toEqual(['Cursos', 'ok', 'Guardar', 'mal', 'texto', 'lado']);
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

  it('tells the page where its bar and the actions of a phone end, and whether its halves fit side by side, until it goes', () => {
    let measure = (): void => undefined;
    const watched: Element[] = [];
    const disconnect = vi.fn<() => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe = (element: Element): void => void watched.push(element);
      disconnect = disconnect;
    });
    const wrapper = mount(EditorFrame, { slots: { actions: '<button>Guardar</button>', default: '<p>texto</p>', side: '<p>lado</p>' }, attachTo: document.body });
    const [head, body, end] = ['.frame__head', '.frame__body', '.frame__end'].map((part) => wrapper.get<HTMLElement>(part).element) as [HTMLElement, HTMLElement, HTMLElement];
    expect(watched).toEqual([head, body, end]);
    const told = (width: number): string[] => {
      Object.defineProperty(body, 'clientWidth', { value: width, configurable: true });
      measure();
      return ['--editor-stick', '--editor-frame-foot'].map((name) => document.documentElement.style.getPropertyValue(name));
    };
    Object.defineProperty(head, 'offsetHeight', { value: 64 });
    Object.defineProperty(end, 'offsetHeight', { value: 56 });
    head.style.top = '16px';
    expect(told(960)).toEqual(['80px', '0px']);
    end.style.position = 'fixed'; // as on a phone
    expect(told(959)).toEqual(['80px', '56px']);
    told(0); // out of sight, it has no width to tell
    expect(wrapper.emitted('narrow')).toEqual([[false], [true]]);
    wrapper.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(document.documentElement.style.cssText).toBe('');
  });
});
