// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import type { WidgetAppearanceLevel } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../../test-support/setup';
import WidgetPreview from '../WidgetPreview.vue';

/** The static picture of the widget on the «Widget» page (ADR-0107 §17): drawn from the resolved appearance, decorative to assistive technology, never interactive. */
const t = (key: string): string => i18n.global.t(key);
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

  it('shows only the product name when the brand layer is off', () => {
    const plain = mountPreview({}, { brand: false });
    expect(plain.find('[data-part="preview-mark"]').exists()).toBe(false);
    expect(plain.get('[data-part="preview-header"]').text()).toContain('Billing');
  });

  it('draws the request as cards in the case variant, and as bubbles without any mark beside them in chat', async () => {
    const cases = mountPreview({ variant: 'case' });
    await cases.get('[data-part="preview-views"] [role="tab"]:last-child').trigger('click');
    expect(cases.findAll('[data-part="preview-message-card"]').length).toBeGreaterThan(0);
    expect(cases.find('[data-part="preview-bubble"]').exists()).toBe(false);

    const chat = mountPreview({ variant: 'chat' });
    await chat.get('[data-part="preview-views"] [role="tab"]:last-child').trigger('click');
    expect(chat.findAll('[data-part="preview-bubble"]').length).toBeGreaterThan(0);
    expect(chat.find('[data-part="preview-bubble-mark"]').exists()).toBe(false);
    expect(chat.find('[data-part="preview-composer"]').exists()).toBe(true);
  });
});
