import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, held, mount, never, part, parts, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, COURSE, ACCESS] = [id('1e01'), id('1e02'), id('3a01'), id('2a01')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const passedOffer = { questionCount: 1, passMark: 80, passedAt: DAY as string | null };
const dueOffer = { ...passedOffer, passedAt: null };
const offered = (articleId = KEY, title = 'Cambiar la clave', completion: object | null = null) => ({ id: articleId, title, summary: 'Los pasos para cambiarla.', language: 'es', minutes: 2, completion });
const article = (overrides: object = {}) => ({ ...offered(KEY, 'Cambiar la clave', read), text: 'Abre tu perfil.', number: 4, exam: passedOffer, givesCertificate: true, videos: [], ...overrides });
const design = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } };
const brand = { logo: null as string | null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' };
const walked = { id: COURSE, title: 'Primeros pasos', description: 'Lo que hay que saber.', audience: null, minutes: 6, completedCount: 2, finishedAt: DAY, exam: null, givesCertificate: true };
const summary = (overrides: object = {}) => ({ ...walked, articleCount: 2, ...overrides });
const course = (overrides: object = {}) => ({ ...walked, certificateLook: { design, brand }, sections: [], articles: [offered(KEY, 'Cambiar la clave', read), offered(INVITE, 'Invitar a alguien', read)], ...overrides });
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', courses: [summary()], current: null, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 1 }], learningPaths: [], certificateCount: 2, companyProgress: false, ...overrides });
const forCourse = { id: COURSE, kind: 'COURSE', title: 'Primeros pasos', academyName: 'Academia Obralia', examNumber: null as number | null, earnedOn: '2027-01-03', annulledAt: null as string | null, name: 'Ana Pérez' as string | null, design, brand, signature: null, publicLink: null as object | null };
const ofArticle = { ...forCourse, id: KEY, kind: 'ARTICLE', title: 'Cambiar la clave', examNumber: 2, earnedOn: '2026-12-30' };
const certificate = (overrides: object = {}) => ({ ...forCourse, currentName: 'Ana Pérez', issuedAt: DAY, qr: null, ...overrides });
const exam = (overrides: object = {}) => ({
  id: KEY, kind: 'ARTICLE', title: 'Cambiar la clave', number: 2, questionCount: 1, needed: 1, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, hasCertificate: false, last: null,
  questions: [{ id: id('4a01'), kind: 'TRUE_FALSE', text: 'Se puede compartir.', options: [] }], ...overrides,
});
const passed = { passedAt: DAY, hasCertificate: true, questions: [], last: { answeredAt: DAY, right: 1, total: 1, needed: 1, passed: true, missed: [] } };

const LIST = 'GET /v1/me/certificates';
const OPEN = `PUT /v1/me/certificates/${COURSE}`;
const CORRECT = `PUT /v1/me/certificates/${COURSE}/name`;
const SHARE = `PUT /v1/me/certificates/${COURSE}/public-link`;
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
  const said = (element: Element) =>
    [...(part(element, 'certificate')?.querySelectorAll('.sheet-academy, img, p, dt, dd, a') ?? [])].filter((of) => of.closest('[hidden]') === null).map((of) => of.getAttribute('alt') ?? text(of));
  /** What the list says of each: its title, who listens alone gets the day and the academy, and its state. */
  const listed = (element: Element) => parts(element, 'certificate-item').map((item) => [...item.querySelectorAll('h3, p')].map(text));
  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home()),
    [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', topics: [], articles: [offered()] }),
    [`GET /v1/me/courses/${COURSE}`]: respond.json(course()),
    [`GET /v1/me/articles/${KEY}`]: respond.json(article()),
    [`GET /v1/me/articles/${INVITE}`]: respond.json({ ...offered(INVITE, 'Invitar a alguien', read), text: 'Abre tu equipo.', number: 1, exam: null, givesCertificate: false, videos: [] }),
    [`PUT /v1/me/articles/${KEY}/reading`]: () => new Response(null, { status: 204 }),
    [`PUT /v1/me/articles/${INVITE}/reading`]: () => new Response(null, { status: 204 }),
    [LIST]: respond.json({ items: [forCourse, ofArticle] }),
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
  /** With the certificate of the course open from there. */
  const seeing = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await listing(overrides, attributes);
    await click(mounted.element, parts(mounted.element, 'certificate-button')[0]);
    return mounted;
  };
  /** With the course open, which the home has among those they finished. */
  const walking = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await academy(overrides);
    await click(mounted.element, part(mounted.element, 'course-button'));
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
      const empty = await academy({ 'GET /v1/me/academy': respond.json(home({ courses: [], sections: [] })) });
      expect([text(shadow(empty.element).querySelector('.state-title')), text(part(empty.element, 'my-certificates'))]).toEqual(['Todavía no hay artículos', 'Mis certificados 2']);
    });

    it('open in place of the home, each with its title, the day it was earned and its sheet, and nothing to search in', async () => {
      const { element } = await listing();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Mis certificados']);
      expect(listed(element)).toEqual([
        ['Primeros pasos', 'Obtenido el 3 ene 2027'],
        ['Cambiar la clave', 'Obtenido el 30 dic 2026'],
      ]);
      expect(parts(element, 'certificate-sheet').map(text)).toEqual(['Academia Obralia Certificado Ana Pérez Primeros pasos 3 ene 2027', 'Academia Obralia Certificado Ana Pérez Cambiar la clave 30 dic 2026']);
      expect(part(element, 'certificates')?.tagName).toBe('UL');
      expect(part(element, 'my-certificates')?.getAttribute('aria-current')).toBe('page');
      expect([part(element, 'back'), part(element, 'search')?.classList.contains('aside')]).toEqual([null, true]); // the menu is how to leave them
    });

    it('say which academy gave each only when more than one did, and which were annulled, which only are seen', async () => {
      const { element } = await listing({ [LIST]: respond.json({ items: [{ ...forCourse, annulledAt: '2027-02-04T15:00:00.000Z', publicLink: PUBLIC }, { ...ofArticle, academyName: 'Academia Bodega' }] }) });
      expect(listed(element)).toEqual([
        ['Primeros pasos', 'Academia Obralia', 'Anulado el 4 feb 2027'],
        ['Cambiar la clave', 'Obtenido el 30 dic 2026 · Academia Bodega'],
      ]);
      const [annulled] = parts(element, 'certificate-item');
      expect(text(annulled?.querySelector('[part="certificate-sheet"]'))).toBe('Academia Obralia Certificado Primeros pasos 3 ene 2027 Anulado');
      expect([...(annulled?.querySelectorAll('button') ?? [])].map(text)).toEqual(['Ver']);
    });

    it('say which are public and which private, and offer to share those, naming each way with its certificate', async () => {
      const { element } = await listing({ [LIST]: respond.json({ items: [{ ...forCourse, publicLink: PUBLIC }, { ...ofArticle, publicLink: PRIVATE }, { ...forCourse, id: INVITE, title: 'Otra' }] }) });
      expect(parts(element, 'certificate-state').map((state) => [text(state), state.querySelector('svg') !== null])).toEqual([
        ['Público', true],
        ['Privado', true],
      ]);
      const names = (of: string) => parts(element, of).map((button) => (button.getAttribute('aria-labelledby') ?? '').split(' ').map((other) => text(shadow(element).getElementById(other))).join(' '));
      expect(names('certificate-button')).toEqual(['Ver Primeros pasos', 'Ver Cambiar la clave', 'Ver Otra']);
      expect(names('share-certificate')).toEqual(['Compartir Primeros pasos', 'Compartir Cambiar la clave']);
    });

    it('say that nobody else sees them only while one can still be made public', async () => {
      const about = 'Nadie más los ve hasta que los haces públicos.';
      const one = await listing({ [LIST]: respond.json({ items: [{ ...forCourse, publicLink: PRIVATE }] }) });
      expect(text(part(one.element, 'about'))).toBe(about);
      const none = await listing({ [LIST]: respond.json({ items: [{ ...forCourse, publicLink: PUBLIC }, ofArticle] }) });
      expect(part(none.element, 'about')).toBeNull();
    });

    it('open from their picture as from «Ver», which is where the focus comes back to, and the keyboard does not stop at it', async () => {
      const { element } = await listing();
      const picture = parts(element, 'certificate-sheet')[0]?.parentElement;
      expect([picture?.getAttribute('tabindex'), picture?.tagName]).toEqual([null, 'DIV']);
      await click(element, picture);
      expect(text(focused(element))).toBe('Tu certificado');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(parts(element, 'certificate-button')[0]);
    });

    it('open at what shares it from «Compartir», and come back to it', async () => {
      const { element } = await listing({ [LIST]: respond.json({ items: [{ ...forCourse, publicLink: PRIVATE }] }), [OPEN]: respond.json(certificate({ publicLink: PRIVATE })) });
      await click(element, part(element, 'share-certificate'));
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H3', 'Compártelo']);
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'share-certificate'));
    });

    it('say what became of one seen since they were read, without asking for them again', async () => {
      const after = certificate({ annulledAt: '2027-02-04T15:00:00.000Z' });
      const { api, element } = await seeing({ [OPEN]: respond.json(after) });
      await click(element, part(element, 'back'));
      expect(listed(element)[0]).toEqual(['Primeros pasos', 'Anulado el 4 feb 2027']);
      expect([focused(element), asked(api.calls, 'GET', '/v1/me/certificates')]).toEqual([parts(element, 'certificate-button')[0], 1]);
    });

    it('have the name and the link of one as they were last answered', async () => {
      const { element } = await seeing({
        [LIST]: respond.json({ items: [{ ...forCourse, publicLink: PRIVATE }] }),
        [OPEN]: respond.json(certificate({ currentName: 'Ana Pérez Soto', publicLink: PRIVATE })),
        [CORRECT]: respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto', publicLink: PRIVATE })),
        [SHARE]: respond.json(certificate({ name: 'Ana Pérez Soto', currentName: 'Ana Pérez Soto', publicLink: PUBLIC })),
      });
      await click(element, part(element, 'correct-name'));
      await click(element, part(element, 'share-switch'));
      await click(element, part(element, 'back'));
      expect([text(part(element, 'certificate-state')), text(part(element, 'certificate-sheet'))]).toEqual(['Público', 'Academia Obralia Certificado Ana Pérez Soto Primeros pasos 3 ene 2027']);
    });

    it('are named while they load, and say when there is none left or they could not be read', async () => {
      const loading = await listing({ [LIST]: never });
      expect([text(shadow(loading.element).querySelector('h2')), part(loading.element, 'skeleton') === null]).toEqual(['Mis certificados', false]);
      const none = await listing({ [LIST]: respond.json({ items: [] }) });
      expect(text(shadow(none.element).querySelector('.state-title'))).toBe('Todavía no tienes certificados');
      const { element } = await listing({ [LIST]: [respond.problem(500, 'INTERNAL'), respond.json({ items: [forCourse] })] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(parts(element, 'certificate-button')).toHaveLength(1);
    });

    it('are in the language of the page', async () => {
      const { element } = await listing({}, { lang: 'en' });
      expect(listed(element).map(([, when]) => when)).toEqual(['Earned on Jan 3, 2027', 'Earned on Dec 30, 2026']);
      await click(element, parts(element, 'certificate-button')[1]);
      expect(said(element)).toEqual(['Academia Obralia', 'Certificate', 'This certifies that', 'Ana Pérez', 'passed', 'Cambiar la clave', 'Version 2 of the exam', 'Date', 'December 30, 2026', 'Issued by', 'Academia Obralia']);
    });
  });

  describe('one of them', () => {
    it('opens in place of the list, which is what issues it, and goes back to its row', async () => {
      const { api, element } = await seeing();
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${COURSE}`)).toBe(1);
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Tu certificado']);
      expect(said(element)).toEqual(['Academia Obralia', 'Certificado', 'Se certifica que', 'Ana Pérez', 'completó', 'Primeros pasos', 'Fecha', '3 de enero de 2027', 'Emisor', 'Academia Obralia']);
      expect([...(part(element, 'crumbs')?.querySelectorAll('li') ?? [])].map(text)).toEqual(['Academia', 'Mis certificados', 'Primeros pasos']);
      expect(text(part(element, 'certificate-note'))).toBe('Lleva el nombre de tu cuenta. Si lo corriges en ella, podrás actualizarlo aquí.');
      expect(text(part(element, 'back'))).toBe('Mis certificados');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(parts(element, 'certificate-button')[0]);
    });

    it('says «aprobó» and which exam it was when there was one', async () => {
      const { element } = await listing();
      await click(element, parts(element, 'certificate-button')[1]);
      expect(said(element).slice(4, 7)).toEqual(['aprobó', 'Cambiar la clave', 'Versión 2 del examen']);
    });

    it('says the day as it was where the product is, wherever it is read', async () => {
      vi.stubEnv('TZ', 'America/Santiago');
      const { element } = await seeing();
      expect(said(element)).toContain('3 de enero de 2027');
    });

    it('carries the logo of the product, which says the name of the academy', async () => {
      const logo = 'https://desk.example.test/v1/widget/logos/a/1';
      const { element } = await seeing({ [OPEN]: respond.json(certificate({ brand: { ...brand, logo } })) });
      expect([...(part(element, 'certificate-logo')?.querySelectorAll('img') ?? [])].map((image) => [image.getAttribute('src'), image.getAttribute('alt')])).toEqual([[logo, 'Academia Obralia']]);
      const none = await seeing();
      expect(part(none.element, 'certificate-logo')).toBeNull();
    });

    it('goes to the home from the first crumb', async () => {
      const { element } = await seeing();
      await click(element, part(element, 'crumb'));
      expect([part(element, 'certificate'), text(focused(element))]).toEqual([null, '¿Qué necesitas resolver?']);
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
      expect([part(element, 'share'), part(element, 'correct-name'), part(element, 'certificate-note')]).toEqual([null, null, null]);
      expect(text(part(element, 'annulled'))).toBe('El equipo del producto anuló este certificado el 4 feb 2027. Ya no es válido.');
      expect(said(element)).toEqual(['Academia Obralia', 'Certificado', 'Primeros pasos', 'Fecha', '3 de enero de 2027', 'Anulado', 'Emisor', 'Academia Obralia']);
      expect([...(part(element, 'crumbs')?.querySelectorAll('li') ?? [])].map(text).at(-1)).toBe('Primeros pasos');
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
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${COURSE}/name`)).toBe(1);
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
      expect(asked(api.calls, 'PUT', `/v1/me/certificates/${COURSE}/name`)).toBe(1);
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
    const link = (element: Element) => part(element, 'certificate-link') as HTMLTextAreaElement | null;
    const steps = (element: Element) => [...(part(element, 'share')?.querySelectorAll('li') ?? [])].map((item) => [text(item.querySelector('[aria-hidden]')), text(item.querySelector('h4'))]);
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
      expect([theSwitch(element).getAttribute('role'), theSwitch(element).checked, text(theSwitch(element).closest('label'))]).toEqual(['switch', false, 'Es público']);
      expect([text(part(element, 'share')?.querySelector('h3')), steps(element)]).toEqual([
        'Compártelo',
        [
          ['1', 'Hazlo público'],
          ['2', 'Copia el enlace'],
          ['3', 'Muéstralo en LinkedIn'],
        ],
      ]);
      expect([...(part(element, 'share')?.querySelectorAll('li') ?? [])].slice(1).map((item) => text(item.querySelector('.hint')))).toEqual(['Cuando sea público.', 'Cuando sea público.']);
      expect(text(shadow(element).getElementById(theSwitch(element).getAttribute('aria-describedby') ?? ''))).toBe('Quien tenga el enlace verá tu nombre y lo que lograste. El certificado suma un código QR que lo abre.');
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
      expect([text(link(element)?.labels[0]), text(part(element, 'copy-link'))]).toEqual(['Enlace', 'Copiar']);
      await click(element, part(element, 'copy-link'));
      expect([text(part(element, 'copy-link')), part(element, 'copy-link')?.querySelector('svg') !== null]).toEqual(['Copiado', true]);
      expect([text(part(element, 'share-news')), part(element, 'share-news')?.classList.contains('visually-hidden')]).toEqual(['Copiado: Enlace.', true]);
      const rows = parts(element, 'profile-datum').map((datum) => [text(datum.querySelector('dt')), text(datum.querySelector('dd span')), datum.querySelector('button')?.getAttribute('aria-label') ?? null]);
      expect(rows).toEqual([
        ['Nombre', 'Primeros pasos', 'Copiar Nombre'],
        ['Empresa emisora', 'Academia Obralia', 'Copiar Empresa emisora'],
        ['Fecha de expedición', 'enero de 2027', null], // which is chosen there, not written
        ['URL de la credencial', URL_OF_IT, 'Copiar URL de la credencial'],
      ]);
      for (const button of parts(element, 'copy-datum')) await click(element, button);
      expect(copy.mock.calls.map(([value]) => value)).toEqual([URL_OF_IT, 'Primeros pasos', 'Academia Obralia', URL_OF_IT]);
      expect([text(part(element, 'share-news')), text(part(element, 'copy-link'))]).toEqual(['Copiado: URL de la credencial.', 'Copiar']); // until something else happens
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
      expect([steps(element), part(element, 'share')?.querySelector('ol')]).toEqual([[], null]); // the first step alone, without a number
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
      expect(text(theSwitch(element).closest('label'))).toBe('It is public');
      expect(parts(element, 'profile-datum').map((datum) => text(datum.querySelector('dt')))).toEqual(['Name', 'Issuing organization', 'Issue date', 'Credential URL']);
      expect(text(parts(element, 'profile-datum')[2]?.querySelector('dd'))).toBe('January 2027');
    });
  });

  describe('of a course', () => {
    it('is announced until the course is finished, among the courses and in it', async () => {
      const unfinished = { completedCount: 0, finishedAt: null };
      const { element } = await academy({
        'GET /v1/me/academy': respond.json(home({ courses: [summary(unfinished), summary({ ...unfinished, id: id('3a02'), title: 'Facturar', givesCertificate: false })] })),
        [`GET /v1/me/courses/${COURSE}`]: respond.json(course({ ...unfinished, articles: [offered()] })),
      });
      await click(element, parts(element, 'menu-item')[1]); // «Cursos»
      await click(element, part(element, 'course-button'));
      expect(text(part(element, 'course-receives')?.querySelector('h3'))).toBe('Lo que recibes al terminar');
      expect(part(element, 'see-certificate')).toBeNull();
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'menu-item')[1]);
      expect(parts(element, 'course-button').map((button) => text(button.querySelector('.progress')))).toEqual(['2 artículos · unos 6 minutos Con certificado', '2 artículos · unos 6 minutos']);
    });

    it('is what a finished course leads to', async () => {
      const { element } = await walking();
      expect(text(part(element, 'course-progress'))).toBe('Completado el 3 ene 2027');
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Tu certificado Ver certificado', 'card row']);
      await click(element, part(element, 'see-certificate'));
      expect(said(element)).toContain('Primeros pasos');
      expect(text(part(element, 'back'))).toBe('Primeros pasos');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'see-certificate'));
      const without = await walking({ [`GET /v1/me/courses/${COURSE}`]: respond.json(course({ givesCertificate: false })) });
      expect(part(without.element, 'see-certificate')).toBeNull();
    });

    it('has the look of its product at the end of the course, and once earned the name in it when the list was read', async () => {
      const look = { design: { ...design, header: 'logo', title: { es: 'Constancia', en: 'Record' } }, brand };
      const { element } = await walking({ [`GET /v1/me/courses/${COURSE}`]: respond.json(course({ certificateLook: look })) });
      expect([text(part(element, 'certificate-sheet')), part(element, 'certificate-sheet')?.querySelector('.sheet-crest') !== null]).toEqual(['Academia Obralia Constancia Primeros pasos 3 ene 2027', true]);
      await click(element, part(element, 'crumb'));
      await click(element, part(element, 'my-certificates'));
      await click(element, parts(element, 'menu-item')[0]);
      await click(element, part(element, 'course-button'));
      expect(text(part(element, 'certificate-sheet'))).toBe('Academia Obralia Constancia Ana Pérez Primeros pasos 3 ene 2027');
    });

    it('is offered at the end of the last article, before the way back to the course', async () => {
      const { element } = await walking();
      await click(element, row(element, INVITE));
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Ver certificado del curso', 'secondary']); // the bar holds the one primary button
      expect(text(part(element, 'read-next'))).toBe('Volver al curso');
      await click(element, part(element, 'see-certificate'));
      expect(said(element)).toContain('Primeros pasos');
      expect(text(part(element, 'back'))).toBe('Invitar a alguien');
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
      await click(element, part(element, 'next-question'));
      await click(element, part(element, 'send-answers'));
      expect([text(part(element, 'see-certificate')), part(element, 'see-certificate')?.className]).toEqual(['Ver certificado', 'action']);
      await click(element, part(element, 'see-certificate'));
      expect(text(part(element, 'back'))).toBe('Examen');
      await click(element, part(element, 'back'));
      expect([focused(element) === part(element, 'see-certificate'), part(element, 'exam-result') === null]).toEqual([true, false]);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'see-certificate'))).toBe('Ver certificado'); // and so does the article now
    });

    it('comes before what follows in the course', async () => {
      const { element } = await walking({
        [`GET /v1/me/courses/${COURSE}`]: respond.json(course({ finishedAt: null, completedCount: 1, articles: [offered(KEY, 'Cambiar la clave', read), offered(INVITE, 'Invitar a alguien')] })),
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
