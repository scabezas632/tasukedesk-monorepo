// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ArticleContent } from '@tasuke/sdk';
import ArticleBody from '../ArticleBody.vue';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const read = (text: string, props: { level?: 2 | 3 | 4 } = {}) =>
  mount(ArticleBody, { props: { productId: 'p1', content: { title: 'Planes', summary: 'Qué trae cada uno', text, topicIds: [], language: 'es', video: null, videos: [], captions: null, audio: null, screen: null } satisfies ArticleContent, ...props } });

describe('an article as it is read (ADR-0170 §1)', () => {
  it('shows its tables with a header a screen reader names, each in a box that scrolls and takes the keyboard', () => {
    const wrapper = read('# Planes\n\n| Plan | Trae |\n| --- | --- |\n| **Básico** | [guía](https://example.com/a) |\n\nfin');
    const box = wrapper.get('[data-part="article-table"]');
    expect(box.attributes()).toMatchObject({ tabindex: '0', role: 'group', 'aria-label': 'Tabla' });
    expect(box.findAll('thead th[scope="col"]').map((cell) => cell.text())).toEqual(['Plan', 'Trae']);
    expect(box.findAll('tbody tr td').map((cell) => cell.text())).toEqual(['Básico', 'guía']);
    expect(box.get('tbody strong').text()).toBe('Básico');
    expect(box.get('tbody a').attributes('target')).toBe('_blank');
    expect(wrapper.text().replace(/\s+/g, ' ')).toMatch(/^Qué trae cada uno ?Planes.*fin$/);
  });

  it.each([
    ['NOTE', 'Nota', 'note'],
    ['TIP', 'Consejo', 'tip'],
    ['WARNING', 'Atención', 'warning'],
  ])('says a %s callout with a mark and its word', (kind, word, tone) => {
    const callout = read(`> [!${kind}]\n> Guarda antes.\n>\n> - uno`).get('[data-part="article-callout"]');
    expect(callout.classes()).toContain(`article-callout--${tone}`);
    expect(callout.attributes('role')).toBe('note');
    expect(callout.get('.article-callout__mark').text()).toBe(word);
    expect(callout.get('.article-callout__mark svg').attributes('aria-hidden')).toBe('true');
    expect(callout.findAll('p, li').map((line) => line.text())).toEqual([word, 'Guarda antes.', 'uno']);
  });

  it('shows an image of the product by its words', () => {
    const image = read(`![El menú](attachment:${IMAGE})`).get('img');
    expect(image.attributes()).toMatchObject({ src: `/api/knowledge/products/p1/images/${IMAGE}`, alt: 'El menú', loading: 'lazy' });
    expect(read(`| a |\n| --- |\n| ![El menú](attachment:${IMAGE}) |`).get('.image > img').attributes('alt')).toBe('El menú');
  });

  it('looks at another image anew when it takes the place of the one before', async () => {
    const other = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
    const wrapper = read(`![El menú](attachment:${IMAGE})`);
    const before = wrapper.get('img').element;
    await wrapper.setProps({ content: { ...wrapper.props('content'), text: `![El libro](attachment:${other})` } });
    expect(wrapper.get('img').attributes('src')).toBe(`/api/knowledge/products/p1/images/${other}`);
    expect(wrapper.get('img').element).not.toBe(before);
  });

  it('starts its headings where the page asks, and shows a text that does not parse as its words', () => {
    expect(read('# Uno\n\n## Dos', { level: 3 }).findAll('h3, h4').map((heading) => heading.element.tagName)).toEqual(['H3', 'H4']);
    const broken = read('| a |\n| --- |\n| b | c |\n\n<b>x</b>');
    expect(broken.find('table').exists()).toBe(false);
    expect(broken.text()).toContain('<b>x</b>');
  });
});
