// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../test-support/setup';
import InternalNote from '../InternalNote.vue';

const props = { author: 'Ada Playwright', createdAt: '2026-10-08T12:00:00.000Z', body: 'Pedir logs al cliente\nantes de escalar' };

afterEach(() => setLocale('es'));

describe('the internal note surface', () => {
  it('says out loud that it does not reach the customer', () => {
    const wrapper = mount(InternalNote, { props });
    expect(wrapper.get('[data-part="label"]').text()).toBe('Nota interna · no sale al cliente');
    expect(wrapper.find('[data-part="notice"]').exists()).toBe(false);
  });

  it('says it in English too', () => {
    setLocale('en');
    const wrapper = mount(InternalNote, { props });
    expect(wrapper.get('[data-part="label"]').text()).toBe('Internal note · does not reach the customer');
  });

  // ADR-0156 §11: a note an agent's AI assistant wrote names the assistant next to the author, in both languages.
  it('names the assistant that wrote it next to the author, and says nothing more for a note written in the panel', () => {
    expect(mount(InternalNote, { props: { ...props, viaMcpClient: 'claude' } }).get('[data-part="via-mcp-client"]').text()).toBe('vía Claude');
    expect(mount(InternalNote, { props }).find('[data-part="via-mcp-client"]').exists()).toBe(false);
    setLocale('en');
    expect(mount(InternalNote, { props: { ...props, viaMcpClient: 'claude' } }).get('[data-part="via-mcp-client"]').text()).toBe('via Claude');
  });

  it('is pinned by a blank strip: no letters on the tape, and it is decoration for assistive technology', () => {
    const pin = mount(InternalNote, { props }).get('.note__pin');
    expect(pin.text()).toBe('');
    expect(pin.attributes('aria-hidden')).toBe('true');
  });

  // ADR-0158 §5: who and when lead the note, in its head, before the words.
  it('shows who wrote it and when in its head, with a machine-readable time', () => {
    const wrapper = mount(InternalNote, { props: { ...props, timeZone: 'UTC' } });
    expect(wrapper.get('header [data-part="author"]').text()).toBe('Ada Playwright');
    expect(wrapper.get('header time').attributes('datetime')).toBe('2026-10-08T12:00:00.000Z');
    expect(wrapper.get('header time').text()).toBe('8 oct 2026, 12:00');
    expect(wrapper.find('footer').exists()).toBe(false);
  });

  it('opens a bare address of a PLAIN note through the redirect page (ADR-0108 §2)', () => {
    const wrapper = mount(InternalNote, { props: { ...props, body: 'Logs en https://logs.example.com/run/42.\nRevisar' } });
    expect(wrapper.get('[data-part="body"]').text()).toBe('Logs en https://logs.example.com/run/42.\nRevisar');
    expect(wrapper.get('[data-part="body"] a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Flogs.example.com%2Frun%2F42', target: '_blank', rel: 'noopener noreferrer nofollow' });
  });

  it('keeps the body as text, line breaks included, and never as markup', () => {
    const wrapper = mount(InternalNote, { props: { ...props, body: '<img src=x onerror=alert(1)>\nsegunda línea' } });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.get('[data-part="body"]').text()).toContain('<img src=x onerror=alert(1)>');
    expect(wrapper.get('[data-part="body"]').attributes('style') ?? '').not.toContain('display');
  });

  it('is a landmark of its own, named by what it is, and never wears a triage color', () => {
    const wrapper = mount(InternalNote, { props });
    expect(wrapper.element.tagName).toBe('ARTICLE');
    expect(wrapper.attributes('aria-label')).toBe('Nota interna de Ada Playwright');
    expect(wrapper.classes()).toContain('note');
    expect(wrapper.classes().some((name) => name.startsWith('band'))).toBe(false);
  });

  it('shows a dash for a time it cannot read, and still shows the note', () => {
    const wrapper = mount(InternalNote, { props: { ...props, createdAt: 'garbage' } });
    expect(wrapper.get('time').text()).toBe('—');
    expect(wrapper.get('[data-part="body"]').text()).toContain('Pedir logs');
  });
});
