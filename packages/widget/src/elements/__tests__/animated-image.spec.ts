import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { mount, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ARTICLE, MOVING, STILL] = [id('1e01'), id('1f01'), id('1f02')];
const webp = (flags: number): Blob => new Blob(['RIFF0000WEBPVP8X', new Uint8Array([10, 0, 0, 0, flags, 0, 0, 0])], { type: 'image/webp' });
const [MOVES, STAYS] = [webp(0x02), webp(0x10)];
const FIRST_FRAME = new Blob(['first frame'], { type: 'image/png' });

/** ADR-0179 §9: a GIF among the words of an article, which whoever reads it can pause, and which does not move for whoever asked for less motion. */
describe('an image that moves', () => {
  let addresses: Map<string, Blob>;
  beforeEach(() => {
    addresses = new Map();
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      const address = `blob:${blob === FIRST_FRAME ? 'still' : (blob as Blob).size}-${addresses.size}`;
      addresses.set(address, blob as Blob);
      return address;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((address) => void addresses.delete(address));
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve({ width: 640, height: 360, close: () => undefined })));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(FIRST_FRAME));
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const lessMotion = () => vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener: () => undefined, removeEventListener: () => undefined }) as never);
  const reading = async (words = `Pulsa **Compras**.\n\n![El menú](attachment:${MOVING})\n\n![El libro](attachment:${STILL})`, language = 'es') => {
    stubApi({
      'GET /v1/me/academy': respond.json({ name: null, courses: [], current: null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json({ id: ARTICLE, title: 'Comprar', language: 'es', summary: '', number: 1, completion: null, exam: null, text: words, video: null, videos: [] }),
      [`PUT /v1/me/articles/${ARTICLE}/reading`]: () => new Response(null, { status: 204 }),
      [`GET /v1/me/articles/${ARTICLE}/images/${MOVING}`]: () => new Response(MOVES),
      [`GET /v1/me/articles/${ARTICLE}/images/${STILL}`]: () => new Response(STAYS),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { 'article-id': ARTICLE, lang: language });
    await settle(element);
    return element;
  };
  const image = (element: Element, alt = 'El menú') => shadow(element).querySelector<HTMLImageElement>(`img.inline-image[alt="${alt}"]`);
  const still = (element: Element) => shadow(element).querySelector<HTMLImageElement>('img.still-image');
  const buttons = (element: Element) => [...shadow(element).querySelectorAll<HTMLButtonElement>('[part~="article-image-motion"]')];
  /** Whether its first frame is over it. */
  const isStill = (element: Element) => addresses.get(still(element)?.src ?? '') === FIRST_FRAME;
  const press = async (element: TasukeAcademy) => {
    buttons(element)[0]?.focus();
    buttons(element)[0]?.click();
    await settle(element);
  };

  it('moves, and has a button of its own to pause it; one that does not move has none', async () => {
    const element = await reading();
    expect(buttons(element).map((button) => [button.type, text(button), button.lang])).toEqual([['button', 'Pausar la imagen', 'es']]);
    expect(buttons(element)[0]?.parentElement?.querySelector('img')).toBe(image(element));
    expect([isStill(element), image(element, 'El libro')?.src.startsWith('blob:')]).toEqual([false, true]);
  });

  it('stays at its first frame while it is paused, with its words and over its place, and the button keeps the focus', async () => {
    const element = await reading();
    const shown = image(element);
    await press(element);
    expect([isStill(element), still(element)?.alt, image(element)]).toEqual([true, 'El menú', shown]);
    expect(still(element)?.previousElementSibling).toBe(shown);
    expect([text(buttons(element)[0] ?? null), shadow(element).activeElement]).toEqual(['Reproducir la imagen', buttons(element)[0]]);
    await press(element);
    expect([isStill(element), text(buttons(element)[0] ?? null)]).toEqual([false, 'Pausar la imagen']);
  });

  it('is still for whoever asked for less motion, until they play it', async () => {
    lessMotion();
    const element = await reading();
    expect([isStill(element), text(buttons(element)[0] ?? null)]).toEqual([true, 'Reproducir la imagen']);
    await press(element);
    expect(isStill(element)).toBe(false);
  });

  it('is shown as any other where the browser cannot draw it still; whoever asked for less motion reads its words', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('Not supported')));
    const element = await reading();
    expect([image(element)?.src.startsWith('blob:'), buttons(element)]).toEqual([true, []]);
    document.body.replaceChildren();
    lessMotion();
    const quiet = await reading();
    expect([image(quiet), text(shadow(quiet).querySelector('[part~="inline-image-label"]'))]).toEqual([null, '[imagen: El menú]']);
  });

  it('says it in English, and lets go of its two addresses with the article', async () => {
    const element = await reading(undefined, 'en');
    expect(text(buttons(element)[0] ?? null)).toBe('Pause the image');
    expect(addresses.size).toBe(3);
    element.remove();
    expect(addresses.size).toBe(0);
  });
});
