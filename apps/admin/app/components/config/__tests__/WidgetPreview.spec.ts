// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import type { WidgetAppearanceLevel } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../../test-support/setup';
import WidgetPreview from '../WidgetPreview.vue';

/** The static picture of the widget on the «Widget» page (ADR-0107 §17): drawn from the resolved appearance, decorative to assistive technology, never interactive. */
const t = (key: string): string => i18n.global.t(key);
const mountPreview = (product: WidgetAppearanceLevel, props: { theme?: 'light' | 'dark'; logoUrl?: string | null } = {}) =>
  mount(WidgetPreview, { props: { appearance: resolveWidgetAppearance({ product, organization: {} }), theme: props.theme ?? 'light', logoUrl: props.logoUrl ?? null, productName: 'Billing' } });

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

  it('shows the logo in the header, else the product name', () => {
    expect(mountPreview({}, { logoUrl: '/logo.webp' }).get('[data-part="preview-header"] img').attributes('src')).toBe('/logo.webp');
    const named = mountPreview({});
    expect(named.find('[data-part="preview-header"] img').exists()).toBe(false);
    expect(named.get('[data-part="preview-header"]').text()).toContain('Billing');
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
