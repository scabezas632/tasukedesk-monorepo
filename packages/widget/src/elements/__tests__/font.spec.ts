import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import '../my-tickets.js';
import { BRAND_FONT_WOFF2 } from '../../brand/brand-font.js';
import { resetAppearances } from '../../api/appearance.js';
import { appearanceCssOf } from '../../theme/appearance-sheet.js';
import { anAppearance, mount, respond, settle, shadow, stubApi } from './support.js';

const noTickets = { 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) };
const UNSET = '--_brand-font: initial;';
const STORAGE_KEY = 'tasuke.widget.appearance:https://desk.example.test|prod-1';

/** A FontFace that only records how it was made: happy-dom has none, and a browser test (test/layout.spec.ts) proves the real one draws. */
class RecordedFontFace {
  constructor(
    readonly family: string,
    readonly source: ArrayBuffer | ArrayBufferView | string,
    readonly descriptors: FontFaceDescriptors = {},
  ) {}
  load(): Promise<this> {
    return Promise.resolve(this);
  }
}

let added: RecordedFontFace[];

beforeEach(() => {
  added = [];
  vi.stubGlobal('FontFace', RecordedFontFace);
  // A fresh font set per test, as a new page has: the registration is once per document's set.
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: (face: RecordedFontFace) => added.push(face), [Symbol.iterator]: () => added[Symbol.iterator]() } });
});
afterEach(() => {
  document.body.replaceChildren();
  resetAppearances();
  localStorage.clear();
  Reflect.deleteProperty(document, 'fonts');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bytesOf = (source: RecordedFontFace['source']): Uint8Array =>
  source instanceof ArrayBuffer ? new Uint8Array(source) : ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array();

describe('the bundled face (ADR-0107 point 1)', () => {
  it('registers Plus Jakarta Sans as «Tasuke Sans» with the document, once, from the bytes of the bundle, and writes no sheet for it', async () => {
    stubApi(noTickets);
    const one = await mount('tasuke-my-tickets');
    await mount('tasuke-my-tickets');
    expect(added).toHaveLength(1);
    const [face] = added;
    expect(face?.family).toBe('Tasuke Sans');
    expect(face?.descriptors).toMatchObject({ weight: '400 800', style: 'normal' });
    expect(face?.descriptors.unicodeRange).toContain('U+0020-007E');
    expect(Buffer.from(bytesOf(face?.source ?? '')).equals(Buffer.from(BRAND_FONT_WOFF2, 'base64'))).toBe(true);
    expect(appearanceCssOf(shadow(one))).toBeUndefined();
  });

  // ADR-0170 §8: a page may load the widget's file and the academy's, and each carries the face.
  it.each(['Tasuke Sans', '"Tasuke Sans"'])('leaves it to the file of Tasuke that added it first, whichever way the browser says its family: %s', async (family) => {
    added.push(new RecordedFontFace(family, ''));
    stubApi(noTickets);
    await mount('tasuke-my-tickets');
    expect(added).toHaveLength(1);
  });

  it('waits for its product before registering the face, so a font="host" set after the element was defined never loads it', async () => {
    stubApi(noTickets);
    const element = document.createElement('tasuke-my-tickets') as HTMLElement & { updateComplete: Promise<boolean> };
    document.body.append(element); // defined and rendered before the host has set anything
    await settle(element);
    expect(added).toHaveLength(0);
    element.setAttribute('api-url', 'https://desk.example.test');
    element.setAttribute('product-key', 'prod-1');
    element.setAttribute('font', 'host');
    await settle(element);
    expect(added).toHaveLength(0);
    element.setAttribute('font', 'brand');
    await settle(element);
    expect(added).toHaveLength(1);
  });

  it('font="host" writes in the page\'s font: no face is registered and the sheet unsets the bundled one', async () => {
    stubApi(noTickets);
    const element = await mount('tasuke-my-tickets', { font: 'host' });
    expect(added).toHaveLength(0);
    expect(appearanceCssOf(shadow(element))).toContain(UNSET);
  });

  it('follows a product that asks for the page\'s font, and an explicit font="brand" wins over it', async () => {
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ font: 'host' })) });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toContain(UNSET);

    element.setAttribute('font', 'brand');
    await settle(element);
    expect(appearanceCssOf(shadow(element))).not.toContain(UNSET);
    expect(appearanceCssOf(shadow(element))).toContain('--_product-accent: #0f766e;'); // the rest of the product sheet stays
    expect(added).toHaveLength(1);
  });

  it('with the product\'s font kept from an earlier visit, a host-font product never registers the face', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ etag: '"v1"', appearance: anAppearance({ font: 'host' }) }));
    stubApi({ ...noTickets, 'GET /v1/widget/appearance': respond.json(anAppearance({ font: 'host' })) });
    const element = await mount('tasuke-my-tickets');
    expect(appearanceCssOf(shadow(element))).toContain(UNSET);
    expect(added).toHaveLength(0); // without a kept copy, the bundled face is the default until the read answers

  });

  it('reads an unknown font as no attribute: the product, then the bundled face, decide', async () => {
    stubApi(noTickets);
    const element = await mount('tasuke-my-tickets', { font: 'comic' });
    expect(appearanceCssOf(shadow(element))).toBeUndefined();
    expect(added).toHaveLength(1);
    element.setAttribute('font', ' HOST ');
    await settle(element);
    expect(appearanceCssOf(shadow(element))).toContain(UNSET);
  });

  it('carries on without the face where fonts cannot be added (a strict policy, a test DOM)', async () => {
    stubApi(noTickets);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        add: () => {
          throw new DOMException('blocked', 'SecurityError');
        },
      },
    });
    const element = await mount('tasuke-my-tickets');
    expect(shadow(element).querySelector('[part~="state"]')).not.toBeNull();
  });

  it('tries again on a later mount when adding the face failed once', async () => {
    stubApi(noTickets);
    let refusals = 1;
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        add: (face: RecordedFontFace) => {
          if (refusals-- > 0) throw new DOMException('busy', 'InvalidStateError');
          added.push(face);
        },
        [Symbol.iterator]: () => added[Symbol.iterator](),
      },
    });
    const first = await mount('tasuke-my-tickets');
    expect(added).toHaveLength(0);
    first.setAttribute('lang', 'en'); // another render of the same mount does not ask again
    await settle(first);
    expect(added).toHaveLength(0);
    await mount('tasuke-my-tickets');
    expect(added).toHaveLength(1);
    await mount('tasuke-my-tickets');
    expect(added).toHaveLength(1); // registered: once per document
  });

  it('the launcher passes font to its views', async () => {
    stubApi(noTickets);
    const element = await mount('tasuke-launcher', { font: 'host' });
    shadow(element).querySelector<HTMLButtonElement>('[part~="launcher-button"]')?.click();
    await settle(element);
    expect(shadow(element).querySelector('tasuke-my-tickets')?.getAttribute('font')).toBe('host');
    expect(appearanceCssOf(shadow(element))).toContain(UNSET);
  });
});
