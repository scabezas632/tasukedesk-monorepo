// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import type { WidgetAppearanceLevel } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../../../test-support/setup';
import WidgetPreview from '../WidgetPreview.vue';

/** The static picture of the widget on the «Widget» page (ADR-0107 §17): drawn from the resolved appearance, decorative to assistive technology, never interactive. */
const t = (key: string): string => i18n.global.t(key);
const openView = (wrapper: ReturnType<typeof mountPreview>, view: 'home' | 'empty' | 'thread' | 'solved') => wrapper.get(`[data-part="preview-views"] [id$="-tab-${view}"]`).trigger('click');
const selectedView = (wrapper: ReturnType<typeof mountPreview>): string | undefined => wrapper.get('[data-part="preview-views"] [aria-selected="true"]').attributes('id')?.split('-tab-')[1];
const mountPreview = (product: WidgetAppearanceLevel, props: { theme?: 'light' | 'dark'; logoUrl?: string | null; brand?: boolean } = {}) =>
  mount(WidgetPreview, {
    props: { appearance: resolveWidgetAppearance({ product, organization: {} }), theme: props.theme ?? 'light', logoUrl: props.logoUrl ?? null, productName: 'Billing', ...(props.brand === undefined ? {} : { brand: props.brand }) },
  });

describe('the widget preview', () => {
  it('hides the drawing from assistive technology, says it in words, and holds no control', () => {
    const wrapper = mountPreview({});
    const drawing = wrapper.get('[data-part="preview-drawing"]');
    expect(drawing.attributes('aria-hidden')).toBe('true');
    expect(drawing.attributes('inert')).toBeDefined();
    expect(drawing.findAll('button, a, input, textarea, select')).toHaveLength(0);
    expect(wrapper.get('[data-part="preview-summary"]').text()).toContain(t('config.widget.mode.variantOption.case.label').toLowerCase());
  });

  it('paints the header and the radius of the chosen theme', () => {
    const wrapper = mountPreview({ radius: 0, colors: { dark: { headerBackground: '#222222', headerInk: '#eeeeee' } } }, { theme: 'dark' });
    const style = wrapper.get('[data-part="preview-drawing"]').attributes('style') ?? '';
    expect(style).toContain('--w-header-bg: #222222');
    expect(style).toContain('--w-header-ink: #eeeeee');
    expect(style).toContain('--w-radius: 0px');
  });

  it('shows the logo in the header first, without the Tasuke mark', () => {
    const logo = mountPreview({}, { logoUrl: '/logo.webp' });
    expect(logo.get('[data-part="preview-header"] img').attributes('src')).toBe('/logo.webp');
    expect(logo.find('[data-part="preview-mark"]').exists()).toBe(false);
  });

  it('draws the Tasuke mark as the widget does, the speech bubble and never 助, beside the product name', () => {
    const marked = mountPreview({});
    const mark = marked.get('[data-part="preview-mark"]');
    expect(mark.find('svg path').attributes('d')).toBe('M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z');
    expect(marked.get('[data-part="preview-header"]').text()).not.toContain('助');
    expect(marked.get('[data-part="preview-header"]').text()).toContain('Billing');
  });

  it('draws in the header of every view what opens the size of the text, beside Close (ADR-0175)', async () => {
    const wrapper = mountPreview({}, { logoUrl: '/logo.webp' });
    for (const view of ['home', 'empty', 'thread', 'solved'] as const) {
      await openView(wrapper, view);
      expect(wrapper.get('[data-part="preview-tools"]').text(), view).toMatch(/^Aa\s*×$/);
    }
  });

  it('shows only the product name when the brand layer is off', () => {
    const plain = mountPreview({}, { brand: false });
    expect(plain.find('[data-part="preview-mark"]').exists()).toBe(false);
    expect(plain.get('[data-part="preview-header"]').text()).toContain('Billing');
  });

  it('draws the request as cards in the case variant, and as bubbles without any mark beside them in chat', async () => {
    const cases = mountPreview({ variant: 'case' });
    await openView(cases, 'thread');
    expect(cases.findAll('[data-part="preview-message-card"]').length).toBeGreaterThan(0);
    expect(cases.find('[data-part="preview-bubble"]').exists()).toBe(false);

    const chat = mountPreview({ variant: 'chat' });
    await openView(chat, 'thread');
    expect(chat.findAll('[data-part="preview-bubble"]').length).toBeGreaterThan(0);
    expect(chat.find('[data-part="preview-bubble-mark"]').exists()).toBe(false);
    expect(chat.find('[data-part="preview-composer"]').exists()).toBe(true);
  });

  it('draws Tasu in the empty view while the product shows it, and only the words without it', async () => {
    const shown = mountPreview({});
    await openView(shown, 'empty');
    expect(shown.find('[data-part="preview-tasu"]').exists()).toBe(true);
    expect(shown.get('[data-part="preview-drawing"]').text()).toContain(t('config.widget.preview.sample.emptyTitle'));

    for (const hidden of [mountPreview({ tasu: false }), mountPreview({}, { brand: false })]) {
      await openView(hidden, 'empty');
      expect(hidden.find('[data-part="preview-tasu"]').exists()).toBe(false);
      expect(hidden.get('[data-part="preview-drawing"]').text()).toContain(t('config.widget.preview.sample.emptyTitle'));
    }
  });

  it('stamps the solved request with the seal 済 while the product shows it; without it the status still says it is solved', async () => {
    for (const variant of ['case', 'chat'] as const) {
      const stamped = mountPreview({ variant });
      await openView(stamped, 'solved');
      expect(stamped.get('[data-part="preview-seal"]').text()).toBe('済');
      expect(stamped.get('[data-part="preview-case"]').text()).toContain(t('config.widget.preview.sample.solvedStatus'));
    }

    for (const plain of [mountPreview({ seal: false }), mountPreview({}, { brand: false })]) {
      await openView(plain, 'solved');
      expect(plain.find('[data-part="preview-seal"]').exists()).toBe(false);
      expect(plain.get('[data-part="preview-case"]').text()).toContain(t('config.widget.preview.sample.solvedStatus'));
    }
  });

  it('says in words whether Tasu and the seal show', async () => {
    const wrapper = mountPreview({ tasu: false });
    await openView(wrapper, 'empty');
    expect(wrapper.get('[data-part="preview-summary"]').text()).toContain(t('config.widget.preview.tasuHidden'));
    await openView(wrapper, 'solved');
    expect(wrapper.get('[data-part="preview-summary"]').text()).toContain(t('config.widget.preview.sealShown'));
  });

  it('opens the view where Tasu or the seal lives when its switch changes, so the change shows at once', async () => {
    const wrapper = mountPreview({});
    expect(selectedView(wrapper)).toBe('home');
    await wrapper.setProps({ appearance: resolveWidgetAppearance({ product: { tasu: false }, organization: {} }) });
    expect(selectedView(wrapper)).toBe('empty');
    await wrapper.setProps({ appearance: resolveWidgetAppearance({ product: { tasu: false, seal: false }, organization: {} }) });
    expect(selectedView(wrapper)).toBe('solved');
    await wrapper.setProps({ appearance: resolveWidgetAppearance({ product: { tasu: false, seal: false, radius: 4 }, organization: {} }) });
    expect(selectedView(wrapper)).toBe('solved');
  });

  it('brings the selected tab into a row too narrow for all of them, scrolling the row and never the page', async () => {
    const wrapper = mountPreview({});
    const row = wrapper.get('[data-part="preview-views"]').element as HTMLElement;
    const box = (left: number, right: number): DOMRect => ({ left, right, top: 0, bottom: 40, width: right - left, height: 40, x: left, y: 0, toJSON: () => ({}) });
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(box(0, 200));
    vi.spyOn(wrapper.get('[id$="-tab-solved"]').element, 'getBoundingClientRect').mockReturnValue(box(230, 320));
    vi.spyOn(wrapper.get('[id$="-tab-home"]').element, 'getBoundingClientRect').mockReturnValue(box(-90, -30));
    const pageScroll = vi.spyOn(window, 'scrollTo');

    await wrapper.setProps({ appearance: resolveWidgetAppearance({ product: { seal: false }, organization: {} }) });
    expect(selectedView(wrapper)).toBe('solved');
    expect(row.scrollLeft).toBe(120);

    row.scrollLeft = 120;
    await openView(wrapper, 'home');
    expect(row.scrollLeft).toBe(30);
    expect(pageScroll).not.toHaveBeenCalled();
  });
});
