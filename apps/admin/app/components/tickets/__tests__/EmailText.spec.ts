// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';
import type { BodySegment } from '../../../utils/email-message';
import EmailText from '../EmailText.vue';

const make = (segments: readonly BodySegment[]) => mount(EmailText, { props: { ticketId: 't1', segments }, attachTo: document.body });
const text = (value: string): BodySegment => ({ kind: 'text', text: value });

describe('the bare addresses of a PLAIN body (ADR-0108 §2, §6)', () => {
  it('opens an address of another site through the redirect page, in a new tab, with the address as its words', () => {
    const link = make([text('Hola, el error sale en https://example.com/login?next=%2Fa.\nGracias')]).get('a');
    expect(link.text()).toBe('https://example.com/login?next=%2Fa');
    expect(link.attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Fexample.com%2Flogin%3Fnext%3D%252Fa', target: '_blank', rel: 'noopener noreferrer nofollow' });
  });

  it('keeps every other character as text, the punctuation after the address and the line breaks included', () => {
    const body = 'Ver (https://example.com/a).\nY <https://example.com/b>';
    const wrapper = make([text(body)]);
    expect(wrapper.text()).toBe(body);
    expect(wrapper.findAll('a').map((link) => link.text())).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('opens an address of the panel itself directly', () => {
    const own = `${window.location.origin}/inbox/t-2`;
    expect(make([text(`Es igual a ${own}`)]).get('a').attributes('href')).toBe(own);
  });

  it('never turns the words of a message into markup', () => {
    const wrapper = make([text('<a href="javascript:alert(1)">clic</a> <img src=x onerror=alert(1)>')]);
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toBe('<a href="javascript:alert(1)">clic</a> <img src=x onerror=alert(1)>');
  });

  it('keeps the inline images in their place between the linked words', () => {
    const segments: BodySegment[] = [
      text('Mira https://example.com/a '),
      { kind: 'image', attachmentId: 'i1', alt: 'captura.png', marker: '[image: captura.png]', start: 26 },
      text(' y https://example.com/b'),
    ];
    const wrapper = make(segments);
    const parts = wrapper.findAll('a, img').map((node) => (node.element.tagName === 'IMG' ? `img:${node.attributes('alt')}` : `a:${node.text()}`));
    expect(parts).toEqual(['a:https://example.com/a', 'img:captura.png', 'a:https://example.com/b']);
    expect(wrapper.get('img').attributes('src')).toBe('/api/tickets/t1/attachments/i1?disposition=inline');
  });

  it('gives an image that does not load its marker back as text, never as a link', async () => {
    const wrapper = make([{ kind: 'image', attachmentId: 'i1', alt: 'https://example.com/x.png', marker: '[image: https://example.com/x.png]', start: 0 }]);
    await wrapper.get('img').trigger('error');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toBe('[image: https://example.com/x.png]');
  });
});

describe('the marked links of a PLAIN body (ADR-0108 §4-§6)', () => {
  it('opens the words of a marked link through the redirect page, in a new tab, with the full address on hover', () => {
    const segments: BodySegment[] = [text('Use el '), { kind: 'link', text: 'enlace de recuperación', href: 'https://acme.example/r?t=1', start: 7 }, text(' hoy.')];
    const wrapper = mount(() => h('p', h(EmailText, { ticketId: 't1', segments })));
    const link = wrapper.get('a');
    expect(link.text()).toBe('enlace de recuperación');
    expect(link.attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Facme.example%2Fr%3Ft%3D1', target: '_blank', rel: 'noopener noreferrer nofollow', title: 'https://acme.example/r?t=1' });
    expect(wrapper.text()).toBe('Use el enlace de recuperación hoy.');
  });

  it('opens a marked link to the panel itself directly', () => {
    const own = `${window.location.origin}/inbox/t-2`;
    expect(make([{ kind: 'link', text: 'el otro ticket', href: own, start: 0 }]).get('a').attributes('href')).toBe(own);
  });

  it('never turns the words of a marked link into markup', () => {
    const wrapper = make([{ kind: 'link', text: '<b>clic</b>', href: 'https://acme.example/', start: 0 }]);
    expect(wrapper.find('b').exists()).toBe(false);
    expect(wrapper.get('a').text()).toBe('<b>clic</b>');
  });
});
