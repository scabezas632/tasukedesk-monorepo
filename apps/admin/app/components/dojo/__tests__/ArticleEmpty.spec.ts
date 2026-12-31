// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiState from '../../ui/UiState.vue';
import ArticleEmpty from '../ArticleEmpty.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const momentFor = (writes: boolean): unknown =>
  mount(ArticleEmpty, { props: { productName: 'Mesa de ayuda', writes, phone: false, gaps: [] }, global: { stubs: { NuxtLink } } }).getComponent(UiState).props('moment');

/** ADR-0190: starting something is a moment only for whoever can start it. */
describe('a product without articles', () => {
  it('is a first use for who writes, and no moment for who only reads', () => {
    expect(momentFor(true)).toBe('firstUse');
    expect(momentFor(false)).toBeUndefined();
  });
});
