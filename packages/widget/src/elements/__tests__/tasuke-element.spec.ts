import { html } from 'lit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TasukeElement } from '../tasuke-element.js';
import { renderState } from '../state-view.js';
import './support.js';

class ProbeElement extends TasukeElement {
  configuredTimes = 0;
  protected override configured(): void {
    this.configuredTimes += 1;
  }
  override render() {
    return html`<p>${this.t('thread.you')}</p>
      ${renderState(this, { kind: 'empty', titleKey: 'myTickets.emptyTitle', textKey: 'myTickets.emptyText' })}`;
  }
}
customElements.define('probe-element', ProbeElement);

async function mount(attributes: Record<string, string> = {}): Promise<ProbeElement> {
  const element = document.createElement('probe-element') as ProbeElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  await element.updateComplete;
  return element;
}
const shadow = (element: HTMLElement): ShadowRoot => element.shadowRoot as ShadowRoot;

afterEach(() => document.body.replaceChildren());

describe('TasukeElement', () => {
  it('renders in an open shadow root, in Spanish by default', async () => {
    const element = await mount();
    expect(shadow(element).querySelector('p')?.textContent).toBe('Tú escribiste');
  });

  it('follows its lang attribute, also when it changes', async () => {
    const element = await mount({ lang: 'en' });
    expect(shadow(element).querySelector('p')?.textContent).toBe('You wrote');
    element.setAttribute('lang', 'es');
    await element.updateComplete;
    expect(shadow(element).querySelector('p')?.textContent).toBe('Tú escribiste');
  });

  it('shows Tasu in the brand layer and drops it with brand="off"', async () => {
    const element = await mount();
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
    element.setAttribute('brand', 'off');
    await element.updateComplete;
    expect(shadow(element).querySelector('img')).toBeNull();
    expect(shadow(element).querySelector('[part~="state"]')?.textContent).toContain('Todavía no tienes consultas');
  });

  it('adds no theme of its own: a page that asks for none keeps the light theme, and an unknown value is left for the CSS to ignore', async () => {
    const element = await mount();
    expect(element.theme).toBeUndefined();
    expect(element.hasAttribute('theme')).toBe(false);
    element.setAttribute('theme', 'sepia');
    await element.updateComplete;
    expect(element.theme).toBe('sepia');
  });

  it('reflects the theme property to the attribute the CSS reads, also when it is cleared', async () => {
    const element = await mount();
    element.theme = 'dark';
    await element.updateComplete;
    expect(element.getAttribute('theme')).toBe('dark');
    element.theme = 'auto';
    await element.updateComplete;
    expect(element.getAttribute('theme')).toBe('auto');
    element.theme = undefined;
    await element.updateComplete;
    expect(element.hasAttribute('theme')).toBe(false);
  });

  it('reads the theme attribute into the property', async () => {
    const element = await mount({ theme: 'dark' });
    expect(element.theme).toBe('dark');
  });

  it('is configured once it has an API, a product key and a token callback, in any order', async () => {
    const element = await mount({ 'api-url': 'https://desk.example.test' });
    expect(element.configuredTimes).toBe(0);
    element.getToken = () => 'token';
    await element.updateComplete;
    expect(element.configuredTimes).toBe(0);
    element.setAttribute('product-key', 'prod-1');
    await element.updateComplete;
    expect(element.configuredTimes).toBe(1);
    expect(element.api).toBeDefined();
  });

  it('is configured again when the product changes, with a client of its own', async () => {
    const element = await mount({ 'api-url': 'https://desk.example.test', 'product-key': 'prod-1' });
    element.getToken = () => 'token';
    await element.updateComplete;
    const first = element.api;
    element.setAttribute('product-key', 'prod-2');
    await element.updateComplete;
    expect(element.configuredTimes).toBe(2);
    expect(element.api).not.toBe(first);
  });

  it('shares one client between elements of the same host configuration', async () => {
    const getToken = () => 'token';
    const one = await mount({ 'api-url': 'https://desk.example.test', 'product-key': 'prod-1' });
    const two = await mount({ 'api-url': 'https://desk.example.test', 'product-key': 'prod-1' });
    one.getToken = getToken;
    two.getToken = getToken;
    await Promise.all([one.updateComplete, two.updateComplete]);
    expect(one.api).toBe(two.api);
  });

  // ADR-0116 §2: the same element serves a product group with `group-key` instead of `product-key`; both at once is a configuration error that sends nothing.
  it('is configured with a group key in place of a product key', async () => {
    const element = await mount({ 'api-url': 'https://desk.example.test', 'group-key': 'group-1' });
    element.getToken = () => 'token';
    await element.updateComplete;
    expect(element.configuredTimes).toBe(1);
    expect(element.api).toBeDefined();
    expect(element.configError).toBe('errors.CONFIG');
  });

  it('refuses a product key and a group key together: no client, nothing read, and an error that says why', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    const element = await mount({ 'api-url': 'https://desk.example.test', 'product-key': 'prod-1', 'group-key': 'group-1' });
    element.getToken = () => 'token';
    await element.updateComplete;
    expect(element.configuredTimes).toBe(0);
    expect(element.api).toBeUndefined();
    expect(element.configError).toBe('errors.CONFLICTING_KEYS');
    expect(fetch).not.toHaveBeenCalled(); // not even the public appearance
    element.removeAttribute('product-key');
    await element.updateComplete;
    expect(element.configuredTimes).toBe(1);
    vi.unstubAllGlobals();
  });
});

/** ADR-0172 §2: without `lang` the interface follows the browser too. */
describe('the language of the interface', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  const languageOf = (lang: string | undefined, first: string): string => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue([first]);
    const element = document.createElement('probe-element');
    if (lang !== undefined) element.setAttribute('lang', lang);
    return (element as ProbeElement).language;
  };

  it('is that of `lang`, whatever the browser says', () => {
    expect(languageOf('es', 'en-US')).toBe('es');
    expect(languageOf('pt', 'en-US')).toBe('es');
    expect(languageOf('en', 'es-CL')).toBe('en');
  });

  it('is that of the browser without `lang`, or with a blank one', () => {
    expect(languageOf(undefined, 'en-US')).toBe('en');
    expect(languageOf(' ', 'en-US')).toBe('en');
    expect(languageOf(undefined, 'fr-FR')).toBe('es');
  });
});
