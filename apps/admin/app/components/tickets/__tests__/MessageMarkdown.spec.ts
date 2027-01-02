// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://desk.example.test/inbox/t-1" }
// (the panel is served over https, as the subset's links are: a link to its own pages is one of them)
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MessageMarkdown from '../MessageMarkdown.vue';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const make = (body: string, props: Record<string, unknown> = {}) =>
  mount(MessageMarkdown, { props: { body, imageSource: (id: string) => `/preview/${id}`, fileHref: (id: string) => `/download/${id}`, ...props } });

afterEach(() => vi.unstubAllGlobals());

describe('a message written in the subset (ADR-0087 §8)', () => {
  it('draws real headings under the thread outline, real lists, quotes and code', () => {
    const wrapper = make('# Uno\n\n## Dos\n\n### Tres\n\n- a\n- b\n  1. c\n\n3. tres\n\n> citado\n\n```\nls -la\n```\n\nusar `npm i`');
    expect(wrapper.findAll('h4, h5, h6').map((heading) => `${heading.element.tagName}:${heading.text()}`)).toEqual(['H4:Uno', 'H5:Dos', 'H6:Tres']);
    expect(wrapper.get('ul > li > ol > li').text()).toBe('c');
    expect(wrapper.get('ol[start="3"] > li').text()).toBe('tres');
    expect(wrapper.get('blockquote p').text()).toBe('citado');
    expect(wrapper.get('pre code').text()).toBe('ls -la');
    expect(wrapper.get('p code').text()).toBe('npm i');
  });

  it('draws bold, italic, underline and strike, and a line break as one', () => {
    const wrapper = make('**negrita** *cursiva* ++subrayado++ ~~tachado~~\notra línea');
    expect(wrapper.get('strong').text()).toBe('negrita');
    expect(wrapper.get('em').text()).toBe('cursiva');
    expect(wrapper.get('u').text()).toBe('subrayado');
    expect(wrapper.get('s').text()).toBe('tachado');
    expect(wrapper.findAll('p br')).toHaveLength(1);
  });

  it('opens a link, with its visible words, through the redirect page in a new tab that cannot reach back to the panel (ADR-0108 §2)', () => {
    const link = make('[la guía](https://example.com/guia?a=1)').get('a');
    expect(link.text()).toBe('la guía');
    expect(link.attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Fexample.com%2Fguia%3Fa%3D1', target: '_blank', rel: 'noopener noreferrer nofollow' });
  });

  it('opens a link to a page of the panel itself directly', () => {
    const own = `${window.location.origin}/inbox/t-2`;
    expect(make(`[el otro ticket](${own})`).get('a').attributes('href')).toBe(own);
  });

  it('keeps a mailto link as it was: the mail program, not a web page', () => {
    expect(make('[escríbenos](mailto:ayuda@example.com)').get('a').attributes()).toMatchObject({ href: 'mailto:ayuda@example.com', target: '_blank', rel: 'noopener noreferrer' });
  });

  it('turns a bare address of the text into a link through the redirect page, without the punctuation that follows it', () => {
    const wrapper = make('Revisa https://example.com/a. Y **http://example.org/b**, por favor\n\n- (https://example.com/c)');
    const links = wrapper.findAll('a');
    expect(links.map((link) => [link.text(), link.attributes('href'), link.attributes('rel')])).toEqual([
      ['https://example.com/a', '/redirect?url=https%3A%2F%2Fexample.com%2Fa', 'noopener noreferrer nofollow'],
      ['http://example.org/b', '/redirect?url=http%3A%2F%2Fexample.org%2Fb', 'noopener noreferrer nofollow'],
      ['https://example.com/c', '/redirect?url=https%3A%2F%2Fexample.com%2Fc', 'noopener noreferrer nofollow'],
    ]);
    expect(links.every((link) => link.attributes('target') === '_blank')).toBe(true);
    expect(wrapper.get('p').text()).toBe('Revisa https://example.com/a. Y http://example.org/b, por favor');
    expect(wrapper.get('strong a').text()).toBe('http://example.org/b');
  });

  it('never puts a link inside a link, nor in code', () => {
    const wrapper = make('[ver https://example.com/a](https://example.com/b) `https://example.com/c`\n\n```\nhttps://example.com/d\n```');
    expect(wrapper.findAll('a')).toHaveLength(1);
    expect(wrapper.get('a').text()).toBe('ver https://example.com/a');
    expect(wrapper.find('code a').exists()).toBe(false);
  });

  it('shows an inline image through the source it is given, with its alt, and a file as a download chip', () => {
    const wrapper = make(`![captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`);
    expect(wrapper.get('img').attributes()).toMatchObject({ src: `/preview/${IMAGE}`, alt: 'captura' });
    const file = wrapper.get('[data-part="inline-file"]');
    expect(file.text()).toBe('log.txt');
    expect(file.attributes()).toMatchObject({ href: `/download/${FILE}`, download: 'log.txt' });
  });

  // ADR-0195 §1: a file within the text asks like one under it.
  it('asks before downloading a file of the text the antivirus could not check, and only then', async () => {
    const fetched = vi.fn(() => Promise.resolve(new Response('{}', { status: 410, headers: { 'content-type': 'application/problem+json' } })));
    vi.stubGlobal('fetch', fetched);
    const wrapper = make(`[planos.zip](attachment:${FILE}) y [log.txt](attachment:${IMAGE})`, { fileUnscannable: (id: string) => id === FILE });
    const [locked, clean] = wrapper.findAll('[data-part="inline-file"]');
    expect([locked!.element.tagName, clean!.element.tagName]).toEqual(['BUTTON', 'A']);
    await locked!.trigger('click');
    const dialog = wrapper.get<HTMLDialogElement>('dialog');
    expect(dialog.element.open).toBe(true);
    expect(dialog.text()).toContain('planos.zip');
    expect(fetched).not.toHaveBeenCalled();
    await wrapper.get('[data-part="unscannable-download"]').trigger('click');
    expect(fetched.mock.calls.map(([url]: unknown[]) => url)).toEqual([`/download/${FILE}`]);
    expect(dialog.element.open).toBe(false);
    await clean!.trigger('click');
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('shows the words of an image it has no source for (a signature image until it has its own route), and the name of a file it cannot offer', () => {
    const wrapper = make(`![logo de Acme](attachment:${IMAGE}) [log.txt](attachment:${FILE})`, { imageSource: () => undefined, fileHref: () => undefined });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.get('[data-part="inline-image-label"]').text()).toBe('[imagen: logo de Acme]');
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.get('[data-part="inline-file"]').text()).toBe('log.txt');
  });

  it('gives an image that does not load its place back to its words', async () => {
    const wrapper = make(`![captura](attachment:${IMAGE})`);
    await wrapper.get('img').trigger('error');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.get('[data-part="inline-image-label"]').text()).toBe('[imagen: captura]');
  });

  it('never interprets HTML: a body that does not parse is shown as its plain text', () => {
    const wrapper = make('<img src=x onerror=alert(1)> **hola**');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.find('strong').exists()).toBe(false);
    expect(wrapper.text()).toBe('<img src=x onerror=alert(1)> **hola**');
  });
});
