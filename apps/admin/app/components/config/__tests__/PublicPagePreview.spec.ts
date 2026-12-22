// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { resolvePublicPages } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGE_SAMPLE } from '../../../utils/public-page-sample';
import type { PublicPageState } from '../../../utils/public-page-sample';
import PublicPagePreview from '../PublicPagePreview.vue';

const drawing = (state: PublicPageState, language: 'es' | 'en' = 'es') =>
  mount(PublicPagePreview, { props: { page: 'form', appearance: resolvePublicPages({ product: {}, organization: {} }), theme: 'light', logoUrl: null, productName: 'Demo', language, state } }).get('[data-part="page-drawing"]');

// ADR-0163 §8: the page ends offering what may still be done, so its preview does.
describe('the preview of the finished form', () => {
  it.each(['es', 'en'] as const)('ends in green and shows what may still be replaced and added, and until when (%s)', (language) => {
    const sample = PUBLIC_PAGE_SAMPLE[language];
    const done = drawing('done', language);
    expect(done.find('.p-tick').exists()).toBe(true);
    for (const text of [sample.complete, sample.completeText, sample.receivedTitle, sample.mayStill, sample.received, sample.replace, sample.add, sample.moreFiles, sample.send]) expect(done.text()).toContain(text);
  });

  it('ends in the green of the page, not in the colour of the brand', () => {
    expect(drawing('done').attributes('style')).toContain('--p-done: #15803d');
  });

  it('shows none of it before', () => {
    for (const state of ['open', 'errors'] as const) expect(drawing(state).text()).not.toContain(PUBLIC_PAGE_SAMPLE.es.replace);
  });
});
