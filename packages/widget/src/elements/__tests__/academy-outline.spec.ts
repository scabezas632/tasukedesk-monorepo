import { parseArticleMarkdown } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { outlineOf } from '../academy-outline.js';
import { click, focused, mount, part, parts, respond, settle, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [COURSE, FIRST, SECOND, VIDEO] = [id('3a01'), id('1e01'), id('1e02'), id('1f01')];
const LONG = ['Cuando cambias de teléfono, la aplicación te pide entrar otra vez.', '## Antes de empezar', 'Mira tu versión.', '## Pide un código', 'Llega en un minuto.', '### Por correo', 'Revisa el que diste.', '> [!WARNING]\n> Envía tus registros antes.', '> [!TIP]\n> Guarda tu clave.', '> [!NOTE]\n> Vence en 30 días.', '## Si no llega', 'Revisa el correo no deseado.'].join('\n\n');

const written = (markdown: string) => {
  const parsed = parseArticleMarkdown(markdown);
  if (!parsed.ok) throw new Error('the markdown of the test does not parse');
  return [...outlineOf(parsed.document).values()].map(({ level, id: name, text: words }) => `${level} ${words}${name === undefined ? '' : ` #${name}`}`);
};

/** ADR-0186: what a person jumps to with the headings of a page. */
describe('the outline of an article', () => {
  it.each([
    ['a level under another', '## Uno\n\n### Dos\n\n## Tres', ['3 Uno #heading-1', '4 Dos', '3 Tres #heading-3']],
    ['a level that was skipped', '# Uno\n\n### Dos', ['3 Uno #heading-1', '4 Dos']],
    ['one that starts below', '### Uno\n\n## Dos\n\n### Tres', ['3 Uno #heading-1', '3 Dos #heading-2', '4 Tres']],
    ['a heading with emphasis', '## El **correo** de `Perfil`', ['3 El correo de Perfil #heading-1']],
    ['one inside a callout, that is under what it is in and is no place to go', '## Uno\n\n> [!NOTE]\n> ### Dos', ['3 Uno #heading-1', '4 Dos']],
    ['none', 'Solo palabras.', []],
  ])('goes one level at a time under the title: %s', (_, markdown, expected) => {
    expect(written(markdown)).toEqual(expected);
  });
});

describe('a reading of the academy', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const read = async ({ body = LONG, video = null, course = true, attributes = { layout: 'cover' } }: { body?: string; video?: object | null; course?: boolean; attributes?: Record<string, string> } = {}) => {
    document.body.replaceChildren(); // the DOM of the tests cannot tell the focus of two of them
    const listed = [FIRST, SECOND].map((article, index) => ({ id: article, title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: null }));
    const summary = { id: COURSE, title: 'Primeros pasos', description: '', audience: null, minutes: 4, language: 'es', completedCount: 0, finishedAt: null, exam: null, givesCertificate: false, certificateLook: null };
    const whole = { ...summary, sections: [], articles: listed };
    stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: course ? [{ ...summary, articleCount: 2 }] : [], current: course ? whole : null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(whole),
      ...Object.fromEntries(listed.flatMap((article) => [[`GET /v1/me/articles/${article.id}`, respond.json({ ...article, text: body, number: 1, exam: null, givesCertificate: false, videos: [], video })], [`PUT /v1/me/articles/${article.id}/reading`, () => new Response(null, { status: 204 })]])),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    await settle(element);
    if (course) await click(element, part(element, attributes['layout'] === 'cover' ? 'cover-course' : 'next-step-button'));
    if (course && attributes['layout'] === 'cover') await click(element, part(element, 'course-continue'));
    element.articleId = FIRST;
    await settle(element);
    await settle(element);
    return element;
  };
  const levels = (element: Element) => [...(part(element, 'article')?.querySelectorAll('h2, h3, h4, h5, h6') ?? [])].map((heading) => `${heading.tagName.toLowerCase()} ${text(heading)}`);
  const index = (element: Element) => parts(element, 'outline-link').map((link) => `${text(link)}${link.getAttribute('aria-current') === 'true' ? '*' : ''}`);

  it('has its headings one level at a time under its title in a portal, and as they were inside a product', async () => {
    expect(levels(await read())).toEqual(['h2 Artículo 1', 'h3 Antes de empezar', 'h3 Pide un código', 'h4 Por correo', 'h3 Si no llega']);
    expect(levels(await read({ attributes: {} })).slice(1, 4)).toEqual(['h4 Antes de empezar', 'h4 Pide un código', 'h5 Por correo']);
  });

  it('has an index of its parts beside it, under the content of the course or alone', async () => {
    const element = await read();
    const nav = part(element, 'outline');
    expect(nav?.getAttribute('aria-labelledby')).toBe('outline-title');
    expect(text(nav?.querySelector('h3'))).toBe('En este artículo');
    expect(index(element)).toEqual(['Antes de empezar*', 'Pide un código', 'Si no llega']);
    expect([...(nav?.closest('.reading-aside')?.children ?? [])].map((child) => child.getAttribute('part'))).toEqual(['course-content', 'outline']);
    expect(index(await read({ course: false }))).toHaveLength(3);
  });

  it('has none with fewer than two parts, beside a video of a course, nor inside a product', async () => {
    for (const how of [{ body: '## Una sola\n\nCon su texto.' }, { video: { id: VIDEO, duration: 60, coverId: null, captions: [] } }, { attributes: {} }]) expect(part(await read(how), 'outline')).toBeNull();
  });

  it('takes the keyboard to the part they choose and marks it, and leaves the address as it was', async () => {
    const element = await read();
    const address = window.location.href;
    await click(element, parts(element, 'outline-link')[2]);
    expect(focused(element)?.textContent).toBe('Si no llega');
    expect(index(element)).toEqual(['Antes de empezar', 'Pide un código', 'Si no llega*']);
    expect(window.location.href).toBe(address);
  });

  it('marks the part they are reading as the page moves', async () => {
    const watching: Array<{ moved: () => void; seen: Element[] }> = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        readonly seen: Element[] = [];
        constructor(moved: () => void) {
          watching.push({ moved, seen: this.seen });
        }
        observe(element: Element): void {
          this.seen.push(element);
        }
        disconnect(): void {
          this.seen.length = 0;
        }
      },
    );
    const element = await read();
    const [watch] = watching.filter(({ seen }) => seen.length > 0);
    expect(watch?.seen.map(({ textContent }) => textContent)).toEqual(['Antes de empezar', 'Pide un código', 'Si no llega']);
    const at = (...tops: number[]) => watch?.seen.forEach((heading, place) => (heading.getBoundingClientRect = () => ({ top: tops[place] ?? 0, bottom: 0 }) as DOMRect));
    at(-600, 90, 500);
    watch?.moved();
    await settle(element);
    expect(index(element)).toEqual(['Antes de empezar', 'Pide un código*', 'Si no llega']);
    // Too near the end to reach the top: what they chose stays marked until the page moves again.
    await click(element, parts(element, 'outline-link')[2]);
    watch?.moved();
    await settle(element);
    expect(index(element)[2]).toBe('Si no llega*');
    at(-900, -300, 200);
    watch?.moved();
    await settle(element);
    expect(index(element)[2]).toBe('Si no llega*');
    at(300, 900, 1500);
    watch?.moved();
    await settle(element);
    expect(index(element)[0]).toBe('Antes de empezar*');
    element.remove();
    expect(watch?.seen).toEqual([]);
  });

  it('tells a warning, a tip and a note apart', async () => {
    expect(parts(await read(), 'article-callout').map((callout) => `${callout.dataset['kind']}: ${text(callout)}`)).toEqual(['WARNING: Atención Envía tus registros antes.', 'TIP: Consejo Guarda tu clave.', 'NOTE: Nota Vence en 30 días.']);
  });
});
