import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import '../launcher.js';
import type { TasukeElement } from '../tasuke-element.js';
import { appearanceCssOf } from '../../theme/appearance-sheet.js';
import { chooseTextSize } from '../text-size.js';
import { mount, part, respond, settle, shadow, stubApi, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  chooseTextSize(100);
  localStorage.clear();
});

const ACADEMY = { name: 'Academia', courses: [], sections: [], learningPaths: [], certificateCount: 0, companyProgress: false };
const scaleOf = (element: TasukeElement) => /--_text: ([\d.]+)/.exec(appearanceCssOf(shadow(element)) ?? '')?.[1] ?? '1';

async function press(element: TasukeElement, name: string): Promise<void> {
  part(element, name)?.click();
  await settle(element);
}

async function launcher(attributes: Record<string, string> = {}): Promise<TasukeElement> {
  stubApi({ 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }), 'GET /v1/me/academy': respond.json(ACADEMY) });
  const element = await mount<TasukeElement>('tasuke-launcher', attributes);
  await press(element, 'launcher-button');
  return element;
}

describe('the size of the text in the panel of the launcher', () => {
  it('is offered by one button of the header, which opens the steps', async () => {
    const element = await launcher();
    const button = part(element, 'text-size-button');
    expect(button?.getAttribute('aria-label')).toBe('Tamaño del texto');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(part(element, 'text-size')).toBeNull();
    await press(element, 'text-size-button');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(shadow(element).getElementById(button?.getAttribute('aria-controls') ?? '')?.contains(part(element, 'text-size'))).toBe(true);
    await press(element, 'text-size-button');
    expect(part(element, 'text-size')).toBeNull();
  });

  it('grows and shrinks the text of the panel and of the view in it, and says the size', async () => {
    const element = await launcher();
    await press(element, 'text-size-button');
    expect(text(part(element, 'text-size-value'))).toBe('Tamaño del texto: 100 %');
    await press(element, 'text-size-larger');
    await press(element, 'text-size-larger');
    const view = shadow(element).querySelector<TasukeElement>('tasuke-my-tickets') as TasukeElement;
    await settle(view);
    expect([scaleOf(element), scaleOf(view)]).toEqual(['1.3', '1.3']);
    const value = part(element, 'text-size-value');
    expect(value?.getAttribute('role')).toBe('status');
    expect(text(value)).toBe('Tamaño del texto: 130 %');
    await press(element, 'text-size-smaller');
    expect(scaleOf(element)).toBe('1.15');
  });

  it('stops at each end without losing the focus of whoever got there', async () => {
    const element = await launcher();
    await press(element, 'text-size-button');
    const [smaller, larger] = [part(element, 'text-size-smaller'), part(element, 'text-size-larger')];
    expect([smaller?.getAttribute('aria-disabled'), larger?.getAttribute('aria-disabled')]).toEqual(['true', 'false']);
    await press(element, 'text-size-smaller');
    expect(scaleOf(element)).toBe('1');
    larger?.focus();
    for (let step = 0; step < 5; step += 1) await press(element, 'text-size-larger');
    expect(scaleOf(element)).toBe('1.5');
    expect([smaller?.getAttribute('aria-disabled'), larger?.getAttribute('aria-disabled')]).toEqual(['false', 'true']);
    expect(larger?.hasAttribute('disabled')).toBe(false);
    expect(shadow(element).activeElement).toBe(larger);
  });

  it('names its buttons in the language of the customer', async () => {
    const names = async (attributes: Record<string, string>) => {
      const element = await launcher(attributes);
      await press(element, 'text-size-button');
      return ['text-size-smaller', 'text-size-larger'].map((name) => part(element, name)?.getAttribute('aria-label'));
    };
    expect(await names({})).toEqual(['Texto más pequeño', 'Texto más grande']);
    expect(await names({ lang: 'en' })).toEqual(['Smaller text', 'Larger text']);
  });

  it('is the one of an earlier visit from the first draw', async () => {
    localStorage.setItem('tasuke.widget.text-size', '150');
    expect(scaleOf(await launcher())).toBe('1.5');
  });
});

describe('the size of the text in the academy', () => {
  it('has its steps in sight, and is the same as that of the help button of the page', async () => {
    const help = await launcher();
    const academy = await mount<TasukeElement>('tasuke-academy');
    await settle(academy);
    await press(academy, 'text-size-larger');
    await settle(help);
    expect([scaleOf(academy), scaleOf(help)]).toEqual(['1.15', '1.15']);
  });

  it('offers nothing to grow while the page has not finished its configuration', async () => {
    stubApi({});
    const academy = document.createElement('tasuke-academy') as TasukeElement;
    document.body.append(academy);
    await settle(academy);
    expect(part(academy, 'text-size')).toBeNull();
  });
});
