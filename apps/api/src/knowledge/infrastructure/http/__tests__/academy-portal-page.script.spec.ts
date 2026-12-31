import { createContext, runInContext } from 'node:vm';
import { Window } from 'happy-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { renderAcademyPortal } from '../academy-portal-page.js';
import { ACADEMY_PORTAL_SCRIPT } from '../academy-portal-page.script.js';

const [PRODUCT, ARTICLE, OTHER] = ['aa', 'f1', 'f2'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];
const HOME = 'https://academia.example.com/';
interface Academy {
  place: Record<string, string>;
  getToken(): Promise<string>;
}

/** ADR-0176 §5: what the page of a portal does for the academy inside it. */
describe('the script of a portal', () => {
  let window: Window;
  let answers: { status: number; body?: object }[];
  let asked: unknown[];
  let written: string[];
  let address: { href: string };
  let onBack: () => void;

  const start = (at = HOME) => {
    window = new Window({ url: at, settings: { handleDisabledFileLoadingAsSuccess: true } }); // the file of the academy is not loaded here
    window.document.write(renderAcademyPortal(
      { owner: { productId: PRODUCT }, url: HOME.slice(0, -1), locale: 'es', title: 'Academia', accountName: 'iBuilder', welcome: { title: '', text: '' }, links: [], ownHeader: false, inside: { courses: false, videos: false, certificates: false }, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }, { signedIn: true },
    ));
    [answers, asked, written, address] = [[], [], [], { href: at }];
    const fetch = (...asking: unknown[]) => {
      asked.push(asking);
      const { status, body } = answers.shift() ?? { status: 500 };
      return Promise.resolve({ status, ok: status === 200, json: () => Promise.resolve(body) });
    };
    const history = { pushState: (_: unknown, __: string, to: URL) => void (written.push(to.href), (address.href = to.href)) };
    const addEventListener = (_: string, listener: () => void) => void (onBack = listener);
    runInContext(ACADEMY_PORTAL_SCRIPT, createContext({ document: window.document, location: address, URL, fetch, history, addEventListener }));
  };
  const academy = () => window.document.querySelector('tasuke-academy') as unknown as Academy & { dispatchEvent(event: unknown): boolean };
  const text = (selector: string) => window.document.querySelector(selector)?.innerHTML.replace(/<(script|noscript|template)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const file = () => window.document.querySelector('script[type="module"]');
  const go = (place: Record<string, string>) => void academy().dispatchEvent(new window.CustomEvent('tasuke:place-changed', { detail: { place } }));
  beforeEach(() => {
    start();
  });

  it('gives the academy a short token each time, asked for from its own page', async () => {
    answers = [{ status: 200, body: { accessToken: 'one' } }, { status: 200, body: { accessToken: 'two' } }];
    expect([await academy().getToken(), await academy().getToken()]).toEqual(['one', 'two']);
    expect(asked[0]).toEqual(['/token', { method: 'POST' }]);
    expect(file()?.getAttribute('src')).toBe('/v1/widget/tasuke-academy.js');
  });

  it('offers to enter again once the session ended, over the academy, and only once', async () => {
    answers = [{ status: 401 }, { status: 401 }, { status: 200, body: { accessToken: 'again' } }];
    await expect(academy().getToken()).rejects.toThrow('401');
    await expect(academy().getToken()).rejects.toThrow('401');
    expect(text('[data-notice]')).toBe('Tu sesión terminó. Vuelve a entrar para seguir y guardar tu avance. Entrar con iBuilder');
    expect(academy()).not.toBeNull();
    await academy().getToken(); // they entered in another tab
    expect(text('[data-notice]')).toBe('');
  });

  it('does not say that the session ended when it is the portal that fails', async () => {
    answers = [{ status: 500 }];
    await expect(academy().getToken()).rejects.toThrow('500');
    expect(text('[data-notice]')).toBe('');
  });

  it('keeps where the customer is in the address, and goes where the address says when the browser goes back (ADR-0188)', () => {
    go({ page: 'courses' });
    go({ page: 'courses', course: OTHER });
    go({ page: 'courses', course: OTHER });
    go({ course: OTHER, article: ARTICLE });
    go({});
    expect(written).toEqual([`${HOME}?tasuke-page=courses`, `${HOME}?tasuke-page=courses&tasuke-course=${OTHER}`, `${HOME}?tasuke-course=${OTHER}&tasuke-article=${ARTICLE}`, HOME]);
    address.href = `${HOME}?tasuke-course=${OTHER}&tasuke-article=${ARTICLE}`;
    onBack();
    expect({ ...academy().place }).toEqual({ course: OTHER, article: ARTICLE });
    go({ course: OTHER, article: ARTICLE });
    expect(written).toHaveLength(4); // that one was already in the address
  });

  it('leaves the rest of the address as it is, and writes nothing over the place it already has', () => {
    start(`${HOME}?tasuke-article=${ARTICLE}&utm=a%20b&tasuke-course=${OTHER}#arriba`);
    go({ course: OTHER, article: ARTICLE });
    expect(written).toEqual([]);
    go({ course: OTHER });
    expect(written).toEqual([`${HOME}?utm=a+b&tasuke-course=${OTHER}#arriba`]);
  });

  it('enters again at the page that was open', async () => {
    start(`${HOME}?tasuke-course=${OTHER}&tasuke-article=${ARTICLE}&tab=2`);
    answers = [{ status: 401 }];
    await expect(academy().getToken()).rejects.toThrow();
    const form = window.document.querySelector('[data-notice] form');
    for (let press = 0; press < 2; press += 1) form?.dispatchEvent(new window.Event('submit', { bubbles: true }));
    expect([...(form?.querySelectorAll('input') ?? [])].map(({ type, name, value }) => [type, name, value])).toEqual([['hidden', 'tasuke-course', OTHER], ['hidden', 'tasuke-article', ARTICLE]]);
  });

  it('says that the academy could not be opened when its file does not come', () => {
    file()?.dispatchEvent(new window.Event('error'));
    expect(text('main')).toContain('No pudimos abrir la academia Vuelve a intentarlo en unos minutos.');
    expect(window.document.querySelector('tasuke-academy')).toBeNull();
  });
});
