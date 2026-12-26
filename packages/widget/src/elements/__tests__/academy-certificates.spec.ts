import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, held, mount, never, part, parts, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, PATH, ACCESS] = [id('1e01'), id('1e02'), id('3a01'), id('2a01')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const passedOffer = { questionCount: 1, passMark: 80, passedAt: DAY as string | null };
const dueOffer = { ...passedOffer, passedAt: null };
const offered = (articleId = KEY, title = 'Cambiar la clave', completion: object | null = null) => ({ id: articleId, title, summary: 'Los pasos para cambiarla.', language: 'es', completion });
const article = (overrides: object = {}) => ({ ...offered(KEY, 'Cambiar la clave', read), text: 'Abre tu perfil.', number: 4, exam: passedOffer, givesCertificate: true, videos: [], ...overrides });
const design = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } };
const walked = { id: PATH, title: 'Primeros pasos', description: 'Lo que hay que saber.', completedCount: 2, finishedAt: DAY, exam: null, givesCertificate: true };
const summary = (overrides: object = {}) => ({ ...walked, articleCount: 2, ...overrides });
const path = (overrides: object = {}) => ({ ...walked, certificateDesign: design, articles: [offered(KEY, 'Cambiar la clave', read), offered(INVITE, 'Invitar a alguien', read)], ...overrides });
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', paths: [summary()], current: null, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 1 }], certificateCount: 2, companyProgress: false, ...overrides });
const ofPath = { id: PATH, kind: 'PATH', title: 'Primeros pasos', academyName: 'Academia Obralia', examNumber: null as number | null, earnedOn: '2027-01-03', annulledAt: null as string | null, name: 'Ana Pérez' as string | null, logo: { light: null, dark: null }, design, signature: null, publicLink: null as object | null };
const ofArticle = { ...ofPath, id: KEY, kind: 'ARTICLE', title: 'Cambiar la clave', examNumber: 2, earnedOn: '2026-12-30' };
const certificate = (overrides: object = {}) => ({ ...ofPath, currentName: 'Ana Pérez', issuedAt: DAY, qr: null, ...overrides });
const exam = (overrides: object = {}) => ({
  id: KEY, kind: 'ARTICLE', title: 'Cambiar la clave', number: 2, questionCount: 1, needed: 1, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, hasCertificate: false, last: null,
  questions: [{ id: id('4a01'), kind: 'TRUE_FALSE', text: 'Se puede compartir.', options: [] }], ...overrides,
});
const passed = { passedAt: DAY, hasCertificate: true, questions: [], last: { answeredAt: DAY, right: 1, total: 1, needed: 1, passed: true, missed: [] } };

const LIST = 'GET /v1/me/certificates';
const OPEN = `PUT /v1/me/certificates/${PATH}`;
const CORRECT = `PUT /v1/me/certificates/${PATH}/name`;
const SHARE = `PUT /v1/me/certificates/${PATH}/public-link`;
const URL_OF_IT = 'https://academia.example.com/v1/public/certificates/AZjwwXsufDqdQVpuL4s6AYw3mQ0fJm1mRr0bq1Gk9Zs';
const [PRIVATE, PUBLIC] = [{ shared: false, url: null }, { shared: true, url: URL_OF_IT }];

/** ADR-0170 §7: the certificates, inside the academy. */
describe('<tasuke-academy>: the certificates', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const row = (element: Element, articleId: string) => shadow(element).querySelector<HTMLElement>(`[data-article="${articleId}"]`);
  const asked = (calls: readonly StubbedCall[], method: string, of: string) => calls.filter((call) => call.method === method && call.path === of).length;
  /** What a certificate says, in the order it is heard. */
  const said = (element: Element) => [...(part(element, 'certificate')?.querySelectorAll('p') ?? [])].map(text);
  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home()),
    [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', topics: [], articles: [offered()] }),
    [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path()),
    [`GET /v1/me/articles/${KEY}`]: respond.json(article()),
    [`GET /v1/me/articles/${INVITE}`]: respond.json({ ...offered(INVITE, 'Invitar a alguien', read), text: 'Abre tu equipo.', number: 1, exam: null, givesCertificate: false, videos: [] }),
    [`PUT /v1/me/articles/${KEY}/reading`]: () => new Response(null, { status: 204 }),
    [`PUT /v1/me/articles/${INVITE}/reading`]: () => new Response(null, { status: 204 }),
    [LIST]: respond.json({ items: [ofPath, ofArticle] }),
    [OPEN]: respond.json(certificate()),
    [`PUT /v1/me/certificates/${KEY}`]: respond.json(certificate(ofArticle)),
    ...overrides,
  });
  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi(routes(overrides));
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  /** With «Mis certificados» open. */
  const listing = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await academy(overrides, attributes);
    await click(mounted.element, part(mounted.element, 'my-certificates'));
    return mounted;
  };
  /** With the certificate of the path open from there. */
  const seeing = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await listing(overrides, attributes);
    await click(mounted.element, parts(mounted.element, 'certificate-button')[0]);
    return mounted;
  };
  /** With the path open, which the home has among those they finished. */
  const walking = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await academy(overrides);
    await click(mounted.element, part(mounted.element, 'path-button'));
    return mounted;
  };
  /** With the article open, from its topic. */
  const reading = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await academy(overrides, attributes);
    await click(mounted.element, part(mounted.element, 'topic-button'));
    await click(mounted.element, row(mounted.element, KEY));
    return mounted;
  };

  describe('«Mis certificados»', () => {
    it('are in the menu once there is one, with how many, also when nothing is published any more', async () => {
      const { api, element } = await academy();
      expect(text(part(element, 'my-certificates'))).toBe('Mis certificados 2');
      expect(asked(api.calls, 'GET', '/v1/me/certificates')).toBe(0);
      const none = await academy({ 'GET /v1/me/academy': respond.json(home({ certificateCount: 0 })) });
      expect(part(none.element, 'my-certificates')).toBeNull();
      const empty = await academy({ 'GET /v1/me/academy': respond.json(home({ paths: [], sections: [] })) });
      expect([text(shadow(empty.element).querySelector('.state-title')), text(part(empty.element, 'my-certificates'))]).toEqual(['Todavía no hay artículos', 'Mis certificados 2']);
    });

    it('open in place of the home, each with the day it was earned, and nothing to search in', async () => {
      const { element } = await listing();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Mis certificados']);
      expect(parts(element, 'certificate-button').map(text)).toEqual(['Primeros pasos Obtenido el 3 ene 2027', 'Cambiar la clave Obtenido el 30 dic 2026']);
      expect(part(element, 'my-certificates')?.getAttribute('aria-current')).toBe('page');
      expect([part(element, 'back'), part(element, 'search')?.classList.contains('aside')]).toEqual([null, true]); // the menu is how to leave them
    });

    it('say which academy gave each only when more than one did, and which were annulled', async () => {
      const { element } = await listing({ [LIST]: respond.json({ items: [{ ...ofPath, annulledAt: '2027-02-04T15:00:00.000Z' }, { ...ofArticle, academyName: 'Academia Bodega' }] }) });
      expect(parts(element, 'certificate-button').map(text)).toEqual(['Primeros pasos Academia Obralia Anulado el 4 feb 2027', 'Cambiar la clave Academia Bodega Obtenido el 30 dic 2026']);
    });

    it('say that one was annulled once it was seen to be, without asking for them again', async () => {
      const { api, element } = await seeing({ [OPEN]: respond.json(certificate({ annulledAt: '2027-02-04T15:00:00.000Z' })) });
      await click(element, part(element, 'back'));
      expect(parts(element, 'certificate-button').map(text)).toEqual(['Primeros pasos Anulado el 4 feb 2027', 'Cambiar la clave Obtenido el 30 dic 2026']);
      expect([focused(element), asked(api.calls, 'GET', '/v1/me/certificates')]).toEqual([parts(element, 'certificate-button')[0], 1]);
    });

    it('are named while they load, and say when there is none left or they could not be read', async () => {
      const loading = await listing({ [LIST]: never });
      expect([text(shadow(loading.element).querySelector('h2')), part(loading.element, 'skeleton') === null]).toEqual(['Mis certificados', false]);
      const none = await listing({ [LIST]: respond.json({ items: [] }) });
      expect(text(shadow(none.element).querySelector('.state-title'))).toBe('Todavía no tienes certificados');
      const { element } = await listing({ [LIST]: [respond.problem(500, 'INTERNAL'), respond.json({ items: [ofPath] })] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(parts(element, 'certificate-button')).toHaveLength(1);
    });

    it('are in the language of the page', async () => {
      const { element } = await listing({}, { lang: 'en' });
      expect(parts(element, 'certificate-button').map(text)).toEqual(['Primeros pasos Earned on Jan 3, 2027', 'Cambiar la clave Earned on Dec 30, 2026']);
      await click(element, parts(element, 'certificate-button')[1]);
      expect(said(element)).toEqual(['Academia Obralia', 'Certificate', 'Ana Pérez', 'Passed', 'Cambiar la clave', 'Dec 30, 2026 · Version 2 of the exam']);
    });
  });

  describe('one of them', () => {
    it('opens in place of the list, which is what issues it, and goes back to its row', async () => {
      const { api, element } = await seeing();
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${PATH}`)).toBe(1);
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Tu certificado']);
      expect(said(element)).toEqual(['Academia Obralia', 'Certificado', 'Ana Pérez', 'Completó', 'Primeros pasos', '3 ene 2027']);
      expect(text(part(element, 'certificate-note'))).toBe('Lleva el nombre de tu cuenta. Si lo corriges en ella, podrás actualizarlo aquí.');
      expect(text(part(element, 'back'))).toBe('Volver a Mis certificados');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(parts(element, 'certificate-button')[0]);
    });

    it('says «Aprobó» and which exam it was when there was one', async () => {
      const { element } = await listing();
      await click(element, parts(element, 'certificate-button')[1]);
      expect(said(element)).toEqual(['Academia Obralia', 'Certificado', 'Ana Pérez', 'Aprobó', 'Cambiar la clave', '30 dic 2026 · Versión 2 del examen']);
    });

    it('says the day as it was where the product is, wherever it is read', async () => {
      vi.stubEnv('TZ', 'America/Santiago');
      const { element } = await seeing();
      expect(said(element).at(-1)).toBe('3 ene 2027');
    });

    it('carries the logo of the product, one for each theme, which says nothing the name beside it does not', async () => {
      const [light, dark] = ['https://desk.example.test/v1/widget/logos/a/1', 'https://desk.example.test/v1/widget/logos/a/2'];
      const pictures = (element: Element) => [...(part(element, 'certificate-logo')?.querySelectorAll('img') ?? [])].map((image) => [image.className, image.getAttribute('src'), image.getAttribute('alt')]);
      const both = await seeing({ [OPEN]: respond.json(certificate({ logo: { light, dark } })) });
      expect(pictures(both.element)).toEqual([['logo-light', light, ''], ['logo-dark', dark, '']]);
      const one = await seeing({ [OPEN]: respond.json(certificate({ logo: { light, dark: light } })) });
      expect(pictures(one.element)).toEqual([['', light, '']]);
      const none = await seeing();
      expect(part(none.element, 'certificate-logo')).toBeNull();
    });

    it('is named while it loads, and is asked for again after a failure', async () => {
      const loading = await seeing({ [OPEN]: never });
      expect([text(shadow(loading.element).querySelector('h2')), part(loading.element, 'skeleton') === null]).toEqual(['Tu certificado', false]);
      const { element } = await seeing({ [OPEN]: [respond.problem(500, 'INTERNAL'), respond.json(certificate())] });
      shadow(element).querySelector<HTMLElement>('.state-error button')?.focus();
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(said(element)).toContain('Ana Pérez');
      expect(focused(element)?.tagName).toBe('H2'); // the button went
    });

    it('says what to do when the account has no name, and when there is nothing to open any more', async () => {
      const nameless = await seeing({ [OPEN]: [respond.problem(409, 'CERTIFICATE_NAME_MISSING'), respond.json(certificate())] });
      expect(text(shadow(nameless.element).querySelector('.state-text'))).toBe('Tu cuenta no tiene tu nombre, y el certificado lo lleva. Complétalo en ella y vuelve a intentarlo.');
      await click(nameless.element, shadow(nameless.element).querySelector<HTMLElement>('.state-error button'));
      expect(said(nameless.element)).toContain('Ana Pérez');
      const gone = await seeing({ [OPEN]: respond.problem(404, 'CERTIFICATE_NOT_FOUND') });
      expect([text(shadow(gone.element).querySelector('.state-text')), shadow(gone.element).querySelector('.state-error button')]).toEqual(['Este certificado ya no está disponible.', null]);
    });

    it('says that it was annulled and when, and nothing of what it said', async () => {
      const { element } = await seeing({ [OPEN]: respond.json(certificate({ annulledAt: '2027-02-04T15:00:00.000Z', currentName: 'Ana Pérez Soto' })) });
      expect([part(element, 'certificate'), part(element, 'correct-name'), part(element, 'certificate-note')]).toEqual([null, null, null]);
      expect(text(part(element, 'annulled'))).toBe('Primeros pasos El equipo del producto anuló este certificado el 4 feb 2027. Ya no es válido.');
      expect(text(shadow(element).querySelector('.view'))).not.toContain('Ana Pérez');
    });

    it('drops an answer that arrives after the customer left it, or opened another', async () => {
      const { answer, waiting } = held();
      const { element } = await seeing({ [OPEN]: answer });
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'certificate-button')[1]);
      waiting[0]?.(respond.json(certificate()));
      await settle(element);
      expect(said(element)).toContain('Cambiar la clave');
    });
  });

  describe('the name in it', () => {
    const changed = (overrides: Parameters<typeof stubApi>[0] = {}) => seeing({ [OPEN]: respond.json(certificate({ currentName: 'Ana Pérez Soto' })), ...overrides });

    it('is issued again when the account has another one, which it says', async () => {
      const { api, element } = await changed({ [CORRECT]: respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto' })) });
      expect(said(element)).toContain('Ana Pérez');
      expect(text(part(element, 'name-changed'))).toBe('Tu cuenta tiene ahora otro nombre: Ana Pérez Soto. Actualizar el certificado');
      expect(part(element, 'certificate-note')).toBeNull();
      await click(element, part(element, 'correct-name'));
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${PATH}/name`)).toBe(1);
      expect([said(element).includes('Ana Pérez Soto'), part(element, 'name-changed')]).toEqual([true, null]);
      expect([text(part(element, 'certificate-news')), part(element, 'certificate-news')?.getAttribute('role')]).toEqual(['El certificado ya lleva tu nombre actual.', 'status']);
      expect(focused(element)).toBe(part(element, 'certificate-news'));
    });

    it('stays as it was issued while the account sends none', async () => {
      const { element } = await seeing({ [OPEN]: respond.json(certificate({ currentName: null })) });
      expect([part(element, 'name-changed'), said(element).includes('Ana Pérez')]).toEqual([null, true]);
    });

    it('is sent once however often it is pressed, and says why it could not be changed', async () => {
      const { answer, waiting } = held();
      const { api, element } = await changed({ [CORRECT]: [answer, respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto' }))] });
      await click(element, part(element, 'correct-name'));
      await click(element, part(element, 'correct-name'));
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${PATH}/name`)).toBe(1);
      expect([text(part(element, 'correct-name')), part(element, 'correct-name')?.getAttribute('aria-disabled')]).toEqual(['Actualizando…', 'true']);
      waiting[0]?.(respond.problem(500, 'INTERNAL'));
      await settle(element);
      expect([part(element, 'certificate-error')?.getAttribute('role'), text(part(element, 'certificate-error')) === '']).toEqual(['alert', false]);
      expect(text(part(element, 'correct-name'))).toBe('Actualizar el certificado');
      await click(element, part(element, 'correct-name'));
      expect([part(element, 'certificate-error'), said(element).includes('Ana Pérez Soto')]).toEqual([null, true]);
    });

    it('says that it was annulled meanwhile', async () => {
      const { element } = await changed({
        [OPEN]: [respond.json(certificate({ currentName: 'Ana Pérez Soto' })), respond.json(certificate({ annulledAt: '2027-02-04T15:00:00.000Z' }))],
        [CORRECT]: respond.problem(409, 'CERTIFICATE_ANNULLED'),
      });
      await click(element, part(element, 'correct-name'));
      expect(text(part(element, 'annulled'))).toContain('Ya no es válido.');
      expect(text(focused(element))).toBe('Tu certificado');
    });

    it('is of the certificate it was pressed in, also when the answer comes in another one', async () => {
      const { answer, waiting } = held();
      const { element } = await changed({ [CORRECT]: answer });
      await click(element, part(element, 'correct-name'));
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'certificate-button')[1]);
      waiting[0]?.(respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto' })));
      await settle(element);
      expect([said(element).includes('Cambiar la clave'), text(part(element, 'certificate-news'))]).toEqual([true, '']);
    });
  });

  describe('its public link', () => {
    const theSwitch = (element: Element) => part(element, 'share-switch') as HTMLInputElement;
    const link = (element: Element) => part(element, 'certificate-link') as HTMLInputElement | null;
    const bodies = (calls: readonly StubbedCall[]) => calls.filter(({ method, path: asked }) => `${method} ${asked}` === SHARE).map(({ body }) => body);
    const shared = (publicLink: object | null, overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) =>
      seeing({ [OPEN]: respond.json(certificate({ publicLink })), ...overrides }, attributes);
    const press = async (element: TasukeAcademy) => {
      theSwitch(element).focus();
      await click(element, theSwitch(element));
    };

    it('is nothing to decide while the product offers none', async () => {
      const { element } = await seeing();
      expect(part(element, 'share')).toBeNull();
    });

    it('is off until its person turns it on, which says who will see what, and leads to it', async () => {
      const { api, element } = await shared(PRIVATE, { [SHARE]: respond.json(certificate({ publicLink: PUBLIC })) });
      expect([theSwitch(element).getAttribute('role'), theSwitch(element).checked, text(theSwitch(element).closest('label'))]).toEqual(['switch', false, 'Hacer público mi certificado']);
      expect(text(shadow(element).getElementById(theSwitch(element).getAttribute('aria-describedby') ?? ''))).toBe('Quien tenga el enlace verá tu nombre y lo que lograste. Puedes volver a hacerlo privado cuando quieras.');
      expect([link(element), part(element, 'share-linkedin'), part(element, 'profile')]).toEqual([null, null, null]);
      await press(element);
      expect(bodies(api.calls)).toEqual([{ shared: true }]);
      expect([theSwitch(element).checked, link(element)?.value, link(element)?.readOnly]).toEqual([true, URL_OF_IT, true]);
      expect([text(part(element, 'share-news')), part(element, 'share-news')?.getAttribute('role')]).toEqual(['Tu certificado ya es público.', 'status']);
      expect(focused(element)).toBe(theSwitch(element));
      expect(said(element)).toContain('Ana Pérez');
    });

    it('is turned off again, and then nothing of it is left', async () => {
      const { api, element } = await shared(PUBLIC, { [SHARE]: respond.json(certificate({ publicLink: PRIVATE })) });
      expect(theSwitch(element).checked).toBe(true);
      await press(element);
      expect(bodies(api.calls)).toEqual([{ shared: false }]);
      expect([theSwitch(element).checked, link(element), part(element, 'share-linkedin'), part(element, 'profile')]).toEqual([false, null, null, null]);
      expect(text(part(element, 'share-news'))).toBe('Tu certificado ya es privado: su enlace dejó de funcionar.');
      expect(focused(element)).toBe(theSwitch(element));
    });

    it('is shared on LinkedIn by whoever presses it, in another tab that knows nothing of this one', async () => {
      const { element } = await shared(PUBLIC);
      const way = part(element, 'share-linkedin') as HTMLAnchorElement;
      expect([text(way), way.getAttribute('href'), way.target, way.rel]).toEqual(['Compartir en LinkedIn', `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(URL_OF_IT)}`, '_blank', 'noopener noreferrer']);
    });

    it('is copied, as each thing the profile of LinkedIn asks for is, and says which', async () => {
      const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
      const { element } = await shared(PUBLIC);
      await click(element, part(element, 'copy-link'));
      expect(text(part(element, 'share-news'))).toBe('Copiado: Enlace de tu certificado.');
      const rows = parts(element, 'profile-datum').map((datum) => [text(datum.querySelector('dt')), text(datum.querySelector('dd span')), datum.querySelector('button')?.getAttribute('aria-label') ?? null]);
      expect(rows).toEqual([
        ['Nombre', 'Primeros pasos', 'Copiar Nombre'],
        ['Empresa emisora', 'Academia Obralia', 'Copiar Empresa emisora'],
        ['Fecha de expedición', 'enero de 2027', null], // which is chosen there, not written
        ['URL de la credencial', URL_OF_IT, 'Copiar URL de la credencial'],
      ]);
      for (const button of parts(element, 'copy-datum')) await click(element, button);
      expect(copy.mock.calls.map(([value]) => value)).toEqual([URL_OF_IT, 'Primeros pasos', 'Academia Obralia', URL_OF_IT]);
      expect(text(part(element, 'share-news'))).toBe('Copiado: URL de la credencial.');
    });

    it('says to copy it by hand where the page may not, and is selected whole to do so', async () => {
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'));
      const { element } = await shared(PUBLIC);
      await click(element, part(element, 'copy-link'));
      expect(text(part(element, 'share-news'))).toBe('No se pudo copiar. Selecciona el texto y cópialo.');
      link(element)?.focus();
      expect([link(element)?.selectionStart, link(element)?.selectionEnd]).toEqual([0, URL_OF_IT.length]);

      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as never); // a page over http has none
      const insecure = await shared(PUBLIC);
      await click(insecure.element, part(insecure.element, 'copy-link'));
      expect(text(part(insecure.element, 'share-news'))).toBe('No se pudo copiar. Selecciona el texto y cópialo.');
    });

    it('is sent once however often it is pressed, and says why it could not be changed', async () => {
      const { answer, waiting } = held();
      const { api, element } = await shared(PRIVATE, { [SHARE]: [answer, respond.json(certificate({ publicLink: PUBLIC }))] });
      await press(element);
      await press(element);
      expect([bodies(api.calls), theSwitch(element).checked, theSwitch(element).getAttribute('aria-disabled')]).toEqual([[{ shared: true }], true, 'true']);
      waiting[0]?.(respond.problem(500, 'INTERNAL'));
      await settle(element);
      expect([part(element, 'share-error')?.getAttribute('role'), text(part(element, 'share-error')) === '']).toEqual(['alert', false]);
      expect([theSwitch(element).checked, theSwitch(element).getAttribute('aria-disabled'), link(element)]).toEqual([false, 'false', null]);
      await press(element);
      expect([part(element, 'share-error'), link(element)?.value]).toEqual([null, URL_OF_IT]);
    });

    it('is changed one thing at a time with the name', async () => {
      const { answer, waiting } = held();
      const { api, element } = await shared(PRIVATE, { [OPEN]: respond.json(certificate({ currentName: 'Ana Pérez Soto', publicLink: PRIVATE })), [CORRECT]: answer });
      await click(element, part(element, 'correct-name'));
      await press(element);
      expect([bodies(api.calls), theSwitch(element).checked, theSwitch(element).getAttribute('aria-disabled')]).toEqual([[], false, 'true']);
      waiting[0]?.(respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto', publicLink: PRIVATE })));
      await settle(element);
      expect([said(element).includes('Ana Pérez Soto'), text(part(element, 'certificate-news')), theSwitch(element).getAttribute('aria-disabled')]).toEqual([true, 'El certificado ya lleva tu nombre actual.', 'false']);
    });

    it('says that it does not work while the product offers none any more, and is only turned off', async () => {
      const { element } = await shared({ shared: true, url: null }, { [SHARE]: respond.json(certificate({ publicLink: null })) });
      expect([theSwitch(element).checked, text(part(element, 'share-hint'))]).toEqual([
        true,
        'El equipo del producto no ofrece enlaces públicos por ahora, así que el tuyo no funciona. Si los vuelve a ofrecer, funcionará otra vez, salvo que lo hagas privado.',
      ]);
      expect([link(element), part(element, 'share-linkedin'), part(element, 'profile')]).toEqual([null, null, null]);
      await press(element);
      expect([part(element, 'share'), text(part(element, 'certificate-news'))]).toEqual([null, 'Tu certificado ya es privado: su enlace dejó de funcionar.']);
      expect(focused(element)).toBe(part(element, 'certificate-news'));
    });

    it('of one that was annulled says what whoever opens it sees, and is only turned off', async () => {
      const annulledAt = '2027-02-04T15:00:00.000Z';
      const { element } = await shared(PUBLIC, { [OPEN]: respond.json(certificate({ annulledAt, publicLink: PUBLIC })), [SHARE]: respond.json(certificate({ annulledAt, publicLink: null })) });
      expect(text(part(element, 'share-hint'))).toBe('Quien abra su enlace verá que se anuló, sin tu nombre.');
      expect([link(element), part(element, 'share-linkedin'), part(element, 'profile')]).toEqual([null, null, null]);
      await press(element);
      expect([part(element, 'share'), text(part(element, 'certificate-news')), part(element, 'annulled') === null]).toEqual([null, 'Tu certificado ya es privado: su enlace dejó de funcionar.', false]);
    });

    it('is not offered any more: it says so, and nothing is left to decide', async () => {
      const { element } = await shared(PRIVATE, { [OPEN]: [respond.json(certificate({ publicLink: PRIVATE })), respond.json(certificate())], [SHARE]: respond.problem(409, 'CERTIFICATE_LINK_NOT_OFFERED') });
      await press(element);
      expect([part(element, 'share'), text(part(element, 'certificate-news'))]).toEqual([null, 'El equipo del producto dejó de ofrecer enlaces públicos.']);
      expect([focused(element), said(element).includes('Ana Pérez')]).toEqual([part(element, 'certificate-news'), true]);
    });

    it('is of the certificate it was pressed in, also when the answer comes in another one', async () => {
      const { answer, waiting } = held();
      const { element } = await shared(PRIVATE, { [SHARE]: answer });
      await press(element);
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'certificate-button')[1]);
      waiting[0]?.(respond.json(certificate({ publicLink: PUBLIC })));
      await settle(element);
      expect([said(element).includes('Cambiar la clave'), link(element)]).toEqual([true, null]);
    });

    it('is in the language of the page', async () => {
      const { element } = await shared(PUBLIC, {}, { lang: 'en' });
      expect(text(theSwitch(element).closest('label'))).toBe('Make my certificate public');
      expect(parts(element, 'profile-datum').map((datum) => text(datum.querySelector('dt')))).toEqual(['Name', 'Issuing organization', 'Issue date', 'Credential URL']);
      expect(text(parts(element, 'profile-datum')[2]?.querySelector('dd'))).toBe('January 2027');
    });
  });

  describe('of a path', () => {
    it('is announced until the path is finished, among the paths and in it', async () => {
      const unfinished = { completedCount: 0, finishedAt: null };
      const { element } = await academy({
        'GET /v1/me/academy': respond.json(home({ paths: [summary(unfinished), summary({ ...unfinished, id: id('3a02'), title: 'Facturar', givesCertificate: false })] })),
        [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path({ ...unfinished, articles: [offered()] })),
      });
      await click(element, parts(element, 'menu-item')[1]); // «Rutas»
      await click(element, part(element, 'path-button'));
      expect(text(part(element, 'path-receives')?.querySelector('h3'))).toBe('Lo que recibes al terminar');
      expect(part(element, 'see-certificate')).toBeNull();
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'menu-item')[1]);
      expect(parts(element, 'path-button').map((button) => text(button.querySelector('.progress')))).toEqual(['2 artículos Con certificado', '2 artículos']);
    });

    it('is what a finished path leads to', async () => {
      const { element } = await walking();
      expect(text(part(element, 'path-progress'))).toBe('Completada el 3 ene 2027');
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Tu certificado Ver certificado', 'card row']);
      await click(element, part(element, 'see-certificate'));
      expect(said(element)).toContain('Primeros pasos');
      expect(text(part(element, 'back'))).toBe('Volver a Primeros pasos');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'see-certificate'));
      const without = await walking({ [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path({ givesCertificate: false })) });
      expect(part(without.element, 'see-certificate')).toBeNull();
    });

    it('is offered at the end of the last article, before the way back to the path', async () => {
      const { element } = await walking();
      await click(element, row(element, INVITE));
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Ver certificado de la ruta', 'secondary']); // the bar holds the one primary button
      expect(text(part(element, 'read-next'))).toBe('Volver a la ruta');
      await click(element, part(element, 'see-certificate'));
      expect(said(element)).toContain('Primeros pasos');
      expect(text(part(element, 'back'))).toBe('Volver a Invitar a alguien');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'see-certificate'));
    });
  });

  describe('of an article with an exam', () => {
    it('is announced with the exam, and offered once it is passed', async () => {
      const due = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ completion: null, exam: dueOffer })) });
      expect(text(part(due.element, 'exam'))).toBe('Examen 1 pregunta. Se aprueba con el 80 % de respuestas correctas. Al aprobar recibes un certificado. Hacer el examen');
      expect(part(due.element, 'see-certificate')).toBeNull();
      const plain = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ completion: null, exam: dueOffer, givesCertificate: false })) });
      expect(text(part(plain.element, 'exam'))).not.toContain('certificado');

      const { element } = await reading();
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Ver certificado', 'secondary']);
      await click(element, part(element, 'see-certificate'));
      expect(said(element)).toContain('Cambiar la clave');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'see-certificate'));
    });

    it('is not offered to whoever had completed the article before it had one', async () => {
      const { element } = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ exam: dueOffer })) });
      expect([text(part(element, 'completed')), part(element, 'see-certificate')]).toEqual(['Completado el 3 ene 2027.', null]);
    });

    it('is the first thing to do after passing the exam, and goes back to how it went', async () => {
      const { element } = await reading({
        [`GET /v1/me/articles/${KEY}`]: respond.json(article({ completion: null, exam: dueOffer })),
        [`GET /v1/me/exams/${KEY}`]: respond.json(exam()),
        [`POST /v1/me/exams/${KEY}/attempts`]: respond.json(exam(passed)),
      });
      await click(element, part(element, 'take-exam'));
      await click(element, shadow(element).querySelector<HTMLElement>('input[type="radio"]'));
      await click(element, part(element, 'send-answers'));
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Ver certificado', 'action']);
      await click(element, part(element, 'see-certificate'));
      expect(text(part(element, 'back'))).toBe('Volver al examen');
      await click(element, part(element, 'back'));
      expect([focused(element) === part(element, 'see-certificate'), part(element, 'exam-result') === null]).toEqual([true, false]);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'see-certificate'))).toBe('Ver certificado'); // and so does the article now
    });

    it('comes before what follows in the path', async () => {
      const { element } = await walking({
        [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path({ finishedAt: null, completedCount: 1, articles: [offered(KEY, 'Cambiar la clave', read), offered(INVITE, 'Invitar a alguien')] })),
        [`GET /v1/me/exams/${KEY}`]: respond.json(exam(passed)),
        [`GET /v1/me/articles/${KEY}`]: respond.json(article({ completion: read, exam: dueOffer })),
      });
      await click(element, row(element, KEY));
      await click(element, part(element, 'take-exam'));
      expect([part(element, 'see-certificate')?.className, part(element, 'next')?.className]).toEqual(['action', 'secondary']);
    });
  });

  it('closes with what it was opened from, as when the customer uses the buttons of the browser', async () => {
    const { element } = await reading();
    await click(element, part(element, 'see-certificate'));
    element.articleId = undefined;
    await settle(element);
    expect([part(element, 'certificate'), part(element, 'my-certificates') === null]).toEqual([null, false]);
    await click(element, part(element, 'my-certificates'));
    await click(element, parts(element, 'certificate-button')[0]);
    element.articleId = KEY;
    await settle(element);
    expect([part(element, 'certificate'), text(shadow(element).querySelector('article h2'))]).toEqual([null, 'Cambiar la clave']);
  });

  it('starts over with another customer', async () => {
    const { element } = await seeing();
    element.getToken = () => 'another-token';
    await settle(element);
    expect([part(element, 'certificate'), text(shadow(element).querySelector('h2'))]).toEqual([null, '¿Qué necesitas resolver?']);
  });

  it('tells nobody of a certificate: not in an address, not in an attribute, not in an event', async () => {
    const seen: string[] = [];
    const dispatched = vi.spyOn(EventTarget.prototype, 'dispatchEvent').mockImplementation(function (this: EventTarget, event: Event) {
      if (event.type.startsWith('tasuke:')) seen.push(event.type);
      return true;
    });
    const { api, element } = await seeing();
    dispatched.mockRestore();
    expect(seen).toEqual([]);
    expect([window.location.href, element.outerHTML, ...api.calls.map(({ path: address }) => address)].join(' ')).not.toMatch(/Ana|P%C3%A9rez/);
  });
});
