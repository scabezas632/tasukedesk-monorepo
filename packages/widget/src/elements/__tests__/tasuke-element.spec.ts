import { html } from 'lit';
import { afterEach, describe, expect, it } from 'vitest';
import { TasukeElement } from '../tasuke-element.js';
import { renderState } from '../state-view.js';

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
    expect(shadow(element).querySelector('p')?.textContent).toBe('Tú');
  });

  it('follows its lang attribute, also when it changes', async () => {
    const element = await mount({ lang: 'en' });
    expect(shadow(element).querySelector('p')?.textContent).toBe('You');
    element.setAttribute('lang', 'es');
    await element.updateComplete;
    expect(shadow(element).querySelector('p')?.textContent).toBe('Tú');
  });

  it('shows Tasu in the brand layer and drops it with brand="off"', async () => {
    const element = await mount();
    expect(shadow(element).querySelector('img[part~="tasu"]')).not.toBeNull();
    element.setAttribute('brand', 'off');
    await element.updateComplete;
    expect(shadow(element).querySelector('img')).toBeNull();
    expect(shadow(element).querySelector('[part~="state"]')?.textContent).toContain('Todavía no tienes consultas');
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
});
