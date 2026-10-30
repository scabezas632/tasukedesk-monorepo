// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import MessageMarkdown from '../MessageMarkdown.vue';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const make = (body: string, props: Record<string, unknown> = {}) =>
  mount(MessageMarkdown, { props: { body, imageSource: (id: string) => `/preview/${id}`, fileHref: (id: string) => `/download/${id}`, ...props } });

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

  it('opens a link, with its visible words, in a new tab that cannot reach back to the panel', () => {
    const link = make('[la guía](https://example.com/guia)').get('a');
    expect(link.text()).toBe('la guía');
    expect(link.attributes()).toMatchObject({ href: 'https://example.com/guia', target: '_blank', rel: 'noopener noreferrer' });
  });

  it('shows an inline image through the source it is given, with its alt, and a file as a download chip', () => {
    const wrapper = make(`![captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`);
    expect(wrapper.get('img').attributes()).toMatchObject({ src: `/preview/${IMAGE}`, alt: 'captura' });
    const file = wrapper.get('[data-part="inline-file"]');
    expect(file.text()).toBe('log.txt');
    expect(file.attributes()).toMatchObject({ href: `/download/${FILE}`, download: 'log.txt' });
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
