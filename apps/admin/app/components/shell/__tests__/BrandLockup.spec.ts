// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import BrandLockup from '../BrandLockup.vue';

describe('the logo of the screens outside the shell', () => {
  it('holds the full lockup for light grounds and the mark for dark ones, both with the name', () => {
    const images = mount(BrandLockup).findAll('img');
    expect(images.map((image) => [image.attributes('src'), image.attributes('alt')])).toEqual([
      ['/brand/logo-lockup.webp', 'Tasuke Desk'],
      ['/brand/logo-mark-on-dark.webp', 'Tasuke Desk'],
    ]);
  });

  it('is the mark and the written name on a dark ground in every theme, with the name said once', () => {
    const wrapper = mount(BrandLockup, { props: { onDark: true } });
    expect(wrapper.findAll('img').map((image) => [image.attributes('src'), image.attributes('alt')])).toEqual([['/brand/logo-mark-on-dark.webp', 'Tasuke Desk']]);
    expect(wrapper.get('[data-part="brand-word"]').text()).toBe('Tasuke Desk');
    expect(wrapper.get('[data-part="brand-word"]').attributes('aria-hidden')).toBe('true');
    expect(wrapper.classes()).toContain('brand-lockup--on-dark');
  });
});
