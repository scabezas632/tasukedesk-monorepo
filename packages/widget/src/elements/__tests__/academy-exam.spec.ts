import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { formatDayTime } from '../../format/dates.js';
import { mount, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, PATH, ACCESS] = [id('1e01'), id('1e02'), id('3a01'), id('2a01')];
const [WHERE, WHICH, SAFE] = [id('4a01'), id('4a02'), id('4a03')];
const [PROFILE, HOME, LETTERS, NUMBERS, NAME] = [id('5a01'), id('5a02'), id('5a03'), id('5a04'), id('5a05')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const offer = { questionCount: 3, passMark: 80, passedAt: null as string | null };
const passedOffer = { ...offer, passedAt: DAY };
const offered = (articleId = KEY, title = 'Cambiar la clave', completion: object | null = null) => ({ id: articleId, title, summary: 'Los pasos para cambiarla.', language: 'es', completion });
const article = (overrides: object = {}) => ({ ...offered(), text: 'Abre tu perfil.', number: 4, exam: offer, videos: [], ...overrides });
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', paths: [], sections: [{ id: ACCESS, label: 'Acceso', articleCount: 2, articles: [offered(), offered(INVITE, 'Invitar a alguien')] }], ...overrides });
const questions = [
  { id: WHERE, kind: 'ONE', text: '¿Dónde se cambia la clave?', options: [{ id: PROFILE, text: 'En tu perfil' }, { id: HOME, text: 'En el inicio' }] },
  { id: WHICH, kind: 'SEVERAL', text: '¿Qué puede llevar?', options: [{ id: LETTERS, text: 'Letras' }, { id: NUMBERS, text: 'Números' }, { id: NAME, text: 'Tu nombre completo' }] },
  { id: SAFE, kind: 'TRUE_FALSE', text: 'Se puede compartir.', options: [] },
];
const exam = (overrides: object = {}) => ({
  id: KEY, kind: 'ARTICLE', title: 'Cambiar la clave', number: 2, questionCount: 3, needed: 3, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, questions, last: null, ...overrides,
});
const missedWhich = { text: '¿Qué puede llevar?', article: { id: KEY, title: 'Cambiar la clave' } };
const failed = { answeredAt: DAY, right: 2, total: 3, needed: 3, passed: false, missed: [missedWhich] };
const afterFailing = (overrides: object = {}) => exam({ attempt: 2, attemptsLeft: 2, last: failed, ...overrides });
const afterPassing = (overrides: object = {}) => exam({ attempt: 2, attemptsLeft: 2, questions: [], passedAt: DAY, last: { ...failed, right: 3, passed: true, missed: [] }, ...overrides });

const GET = `GET /v1/me/exams/${KEY}`;
const POST = `POST /v1/me/exams/${KEY}/attempts`;

/** ADR-0170 §6: the exam, inside the academy. */
describe('<tasuke-academy>: the exam', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const part = (element: Element, name: string) => shadow(element).querySelector<HTMLElement>(`[part~="${name}"]`);
  const parts = (element: Element, name: string) => [...shadow(element).querySelectorAll<HTMLElement>(`[part~="${name}"]`)];
  const focused = (element: Element) => shadow(element).activeElement;
  const row = (element: Element, articleId: string) => shadow(element).querySelector<HTMLElement>(`[data-article="${articleId}"]`);
  const sent = (calls: readonly StubbedCall[]) => calls.filter(({ method }) => method === 'POST').map(({ body }) => body);
  const reads = (calls: readonly StubbedCall[], path: string) => calls.filter((call) => call.method === 'GET' && call.path === path).length;
  const click = async (element: TasukeAcademy, target: HTMLElement | null | undefined) => {
    if (target === null || target === undefined) throw new Error('Nothing to click');
    target.click();
    await settle(element);
  };
  const option = (element: Element, label: string) => parts(element, 'option').find((candidate) => text(candidate) === label)?.querySelector('input') ?? null;
  const checked = (element: Element) => parts(element, 'option').filter((candidate) => candidate.querySelector('input')?.checked === true).map(text);
  const answerAll = async (element: TasukeAcademy) => {
    for (const label of ['En tu perfil', 'Letras', 'Números', 'Falso']) await click(element, option(element, label));
  };
  const never = () => new Promise<Response>(() => undefined) as unknown as Response;
  const held = () => {
    const waiting: Array<(response: Response) => void> = [];
    return { answer: () => new Promise<Response>((resolve) => waiting.push(resolve)) as unknown as Response, waiting };
  };
  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home()),
    [`GET /v1/me/articles/${KEY}`]: respond.json(article()),
    [`GET /v1/me/articles/${INVITE}`]: respond.json({ ...offered(INVITE, 'Invitar a alguien'), text: 'Abre tu equipo.', number: 1, exam: null, videos: [] }),
    [`PUT /v1/me/articles/${KEY}/reading`]: () => new Response(null, { status: 204 }),
    [`PUT /v1/me/articles/${INVITE}/reading`]: () => new Response(null, { status: 204 }),
    [GET]: respond.json(exam()),
    ...overrides,
  });
  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi(routes(overrides));
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  /** With the article open. */
  const reading = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await academy(overrides, attributes);
    await click(mounted.element, row(mounted.element, KEY));
    return mounted;
  };
  /** With its exam open. */
  const taking = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await reading(overrides, attributes);
    await click(mounted.element, part(mounted.element, 'take-exam'));
    return mounted;
  };

  describe('of an article', () => {
    it('takes the place of «Marcar como leído», with what it takes, and is not read until it is asked for', async () => {
      const { api, element } = await reading();
      expect(text(part(element, 'exam'))).toBe('Examen 3 preguntas. Se aprueba con el 80 % de respuestas correctas. Hacer el examen');
      expect(part(element, 'take-exam')?.classList.contains('action')).toBe(true);
      expect([part(element, 'complete'), text(part(element, 'completed'))]).toEqual([null, '']);
      expect(reads(api.calls, `/v1/me/exams/${KEY}`)).toBe(0);
      const one = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ exam: { ...offer, questionCount: 1 } })) });
      expect(text(part(one.element, 'exam'))).toContain('1 pregunta. Se aprueba');
    });

    it('opens in place of the article, with focus on its title, and says who sees what before it is sent', async () => {
      const { element } = await taking();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Examen: Cambiar la clave']);
      expect(part(element, 'article')).toBeNull();
      expect(text(part(element, 'exam-about'))).toBe('Respuestas correctas para aprobar: 3 de 3. Intentos disponibles: 3 de 3 por día.');
      expect(text(part(element, 'exam-note'))).toBe('El equipo del producto y tu empresa pueden ver qué completaste y qué aprobaste. Solo el equipo ve cuántos intentos hiciste.');
      expect(part(element, 'send-answers')?.getAttribute('aria-describedby')).toBe(part(element, 'exam-note')?.id);
    });

    it('asks each question the way its kind is answered, with nothing chosen', async () => {
      const { element } = await taking();
      expect(parts(element, 'question').map((question) => text(question.querySelector('legend')))).toEqual(['Pregunta 1 de 3 ¿Dónde se cambia la clave?', 'Pregunta 2 de 3 ¿Qué puede llevar?', 'Pregunta 3 de 3 Se puede compartir.']);
      expect(parts(element, 'question').map((question) => [...question.querySelectorAll('input')].map(({ type }) => type))).toEqual([['radio', 'radio'], ['checkbox', 'checkbox', 'checkbox'], ['radio', 'radio']]);
      expect(parts(element, 'option').map(text)).toEqual(['En tu perfil', 'En el inicio', 'Letras', 'Números', 'Tu nombre completo', 'Verdadero', 'Falso']);
      expect(parts(element, 'question').map((question) => text(question.querySelector('p.hint')))).toEqual(['', 'Puede haber más de una respuesta correcta.', '']);
      expect(checked(element)).toEqual([]);
    });

    it('sends what was chosen, for the exam and the attempt it was told', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()) });
      await click(element, option(element, 'En el inicio'));
      await click(element, option(element, 'Tu nombre completo'));
      await answerAll(element);
      await click(element, option(element, 'Tu nombre completo')); // it was not
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toEqual([
        { number: 2, attempt: 1, answers: [{ questionId: WHERE, chosen: [PROFILE] }, { questionId: WHICH, chosen: [LETTERS, NUMBERS] }, { questionId: SAFE, chosen: ['FALSE'] }] },
      ]);
    });

    it('says which questions have no answer, and spends no attempt', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()) });
      await click(element, option(element, 'En tu perfil'));
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toEqual([]);
      expect([part(element, 'exam-error')?.getAttribute('role'), text(part(element, 'exam-error'))]).toEqual(['alert', 'Preguntas sin responder: 2.']);
      expect(parts(element, 'question').map((question) => text(question.querySelector('.field-error')))).toEqual(['', 'Falta responder esta pregunta.', 'Falta responder esta pregunta.']);
      expect(focused(element)).toBe(option(element, 'Letras'));
      const described = option(element, 'Letras')?.getAttribute('aria-describedby')?.split(' ').map((one) => text(shadow(element).getElementById(one)));
      expect(described).toEqual(['Puede haber más de una respuesta correcta.', 'Falta responder esta pregunta.']);
      expect([option(element, 'En tu perfil'), option(element, 'Letras')].map((input) => input?.getAttribute('aria-invalid'))).toEqual(['false', 'true']);
      await click(element, option(element, 'Letras'));
      expect(parts(element, 'question').map((question) => text(question.querySelector('.field-error')))).toEqual(['', '', 'Falta responder esta pregunta.']);
      expect(text(part(element, 'exam-error'))).toBe('Preguntas sin responder: 1.');
      await click(element, option(element, 'Falso'));
      expect(part(element, 'exam-error')).toBeNull();
    });

    it('says how it went when it was not enough, and what to review where', async () => {
      const { element } = await taking({ [POST]: respond.json(afterFailing()) });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H3', 'No alcanzaste el mínimo para aprobar']);
      expect(text(part(element, 'exam-score'))).toBe('Respuestas correctas: 2 de 3. Mínimo para aprobar: 3.');
      expect(parts(element, 'missed').map(text)).toEqual(['¿Qué puede llevar?']);
      expect(parts(element, 'question')).toEqual([]);
      expect(text(part(element, 'exam-about'))).toBe('Respuestas correctas para aprobar: 3 de 3. Intentos disponibles: 2 de 3 por día.');
      await click(element, part(element, 'review'));
      expect(text(focused(element))).toBe('Hacer el examen');
      expect(part(element, 'article')).not.toBeNull();
    });

    it('is tried again with nothing chosen, from the first question', async () => {
      const { api, element } = await taking({ [POST]: [respond.json(afterFailing()), respond.json(afterPassing({ attempt: 3 }))] });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      await click(element, part(element, 'try-again'));
      expect(checked(element)).toEqual([]);
      expect(focused(element)).toBe(option(element, 'En tu perfil'));
      expect(part(element, 'exam-result')).toBeNull();
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toMatchObject([{ attempt: 1 }, { attempt: 2 }]);
    });

    it('says when they have another attempt once none is left', async () => {
      const nextAttemptAt = '2027-01-04T15:30:00.000Z';
      const { element } = await taking({ [GET]: respond.json(afterFailing({ attemptsLeft: 0, questions: [], nextAttemptAt })) });
      expect(text(part(element, 'exam-wait'))).toBe(`Ya no te quedan intentos por ahora. Tendrás otro el ${formatDayTime(nextAttemptAt, 'es')}.`);
      expect([part(element, 'try-again'), part(element, 'send-answers')]).toEqual([null, null]);
      expect(parts(element, 'missed')).toHaveLength(1);
    });

    it('shows how the last attempt went to who comes back, before the questions', async () => {
      const { element } = await taking({ [GET]: respond.json(afterFailing()) });
      expect(text(part(element, 'exam-result')?.querySelector('h3'))).toBe('No alcanzaste el mínimo para aprobar');
      expect(parts(element, 'question')).toEqual([]);
      expect(part(element, 'try-again')?.classList.contains('action')).toBe(true);
    });

    it('once passed says so, completes the article and is said in the lists', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()), 'GET /v1/me/academy': [respond.json(home()), respond.json(home({ sections: [{ id: ACCESS, label: 'Acceso', articleCount: 1, articles: [offered(KEY, 'Cambiar la clave', read)] }] }))] });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H3', 'Aprobaste el examen']);
      expect(text(part(element, 'exam-score'))).toBe('Aprobado el 3 ene 2027. Respuestas correctas: 3 de 3.');
      expect([part(element, 'try-again'), part(element, 'exam-about'), part(element, 'review')]).toEqual([null, null, null]);
      expect(reads(api.calls, '/v1/me/academy')).toBe(2);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
      expect([part(element, 'exam'), part(element, 'complete')]).toEqual([null, null]);
      expect(text(focused(element))).toBe('Cambiar la clave');
      expect(reads(api.calls, `/v1/me/articles/${KEY}`)).toBe(1);
      await click(element, part(element, 'back'));
      expect(text(row(element, KEY))).toContain('Completado');
    });

    it('says what was missed also when it was passed', async () => {
      const { element } = await taking({ [POST]: respond.json(afterPassing({ needed: 2, last: { ...failed, needed: 2, passed: true } })) });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(part(element, 'exam-result')?.querySelector('h3'))).toBe('Aprobaste el examen');
      expect(parts(element, 'missed').map(text)).toEqual(['¿Qué puede llevar?']);
    });

    it('is still offered, second to the rest, to who had completed the article before it had one', async () => {
      const { element } = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ completion: read })) });
      expect(text(part(element, 'completed'))).toBe('Completado el 3 ene 2027.');
      expect(part(element, 'take-exam')?.classList.contains('secondary')).toBe(true);
      expect(part(element, 'complete')).toBeNull();
    });

    it('does not ask again who passed it, whose article is marked as read again once it changes', async () => {
      const { api, element } = await reading({
        [`GET /v1/me/articles/${KEY}`]: respond.json(article({ number: 6, exam: passedOffer, completion: { ...read, updated: true } })),
        [`PUT /v1/me/articles/${KEY}/completion`]: respond.json({ completedAt: '2027-02-10T15:00:00.000Z', updated: false }),
      });
      expect(text(part(element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
      expect(part(element, 'exam')).toBeNull();
      part(element, 'complete')?.focus();
      await click(element, part(element, 'complete'));
      expect(api.calls.filter(({ path }) => path.endsWith('/completion')).map(({ body }) => body)).toEqual([{ number: 6 }]);
      expect([part(element, 'complete'), part(element, 'updated')]).toEqual([null, null]);
      expect(focused(element)).toBe(part(element, 'completed'));
    });

    it('says so when it was put while the article was open', async () => {
      const { element } = await reading({ [`GET /v1/me/articles/${KEY}`]: respond.json(article({ exam: null })), [`PUT /v1/me/articles/${KEY}/completion`]: respond.problem(409, 'EXAM_REQUIRED') });
      await click(element, part(element, 'complete'));
      expect(text(part(element, 'complete-error'))).toBe('Este artículo ahora se completa con un examen. Vuelve a abrirlo para hacerlo.');
    });

    it('speaks English when the page does, and says in what language the exam is', async () => {
      const { element } = await taking({ [GET]: respond.json(afterFailing()) }, { lang: 'en' });
      expect(text(shadow(element).querySelector('h2'))).toBe('Exam: Cambiar la clave');
      expect(shadow(element).querySelector('h2 [lang]')?.getAttribute('lang')).toBe('es');
      expect(text(part(element, 'exam-score'))).toBe('Correct answers: 2 of 3. Minimum to pass: 3.');
      expect(parts(element, 'missed').map((missed) => missed.closest('[lang]')?.getAttribute('lang'))).toEqual(['es']);
      await click(element, part(element, 'try-again'));
      expect(parts(element, 'option').slice(-2).map(text)).toEqual(['True', 'False']);
      expect(part(element, 'question')?.closest('[lang]')?.getAttribute('lang')).toBe('es');
      expect(part(element, 'question')?.querySelector('.hint')?.getAttribute('lang')).toBe('en');
    });
  });

  describe('while it is answered', () => {
    it('keeps what was chosen for who goes back to the article, however the questions come the second time', async () => {
      const again = exam({ questions: [questions[2], questions[1], questions[0]] });
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(again)] });
      await click(element, option(element, 'En tu perfil'));
      await click(element, option(element, 'Números'));
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'take-exam'));
      await click(element, part(element, 'take-exam'));
      expect(reads(api.calls, `/v1/me/exams/${KEY}`)).toBe(2);
      expect(checked(element)).toEqual(['Números', 'En tu perfil']);
    });

    describe('with another one open since', () => {
      const [INVITE_GET, INVITED] = [`GET /v1/me/exams/${INVITE}`, exam({ id: INVITE, title: 'Invitar a alguien' })];
      const both = { [`GET /v1/me/articles/${INVITE}`]: respond.json({ ...offered(INVITE, 'Invitar a alguien'), text: 'Abre tu equipo.', number: 1, exam: offer, videos: [] }) };
      const toTheOther = async (element: TasukeAcademy) => {
        await click(element, part(element, 'back'));
        await click(element, part(element, 'back'));
        await click(element, row(element, INVITE));
        await click(element, part(element, 'take-exam'));
      };

      it('keeps what was chosen in each', async () => {
        const { element } = await taking({ ...both, [INVITE_GET]: respond.json(INVITED) });
        await click(element, option(element, 'En tu perfil'));
        await toTheOther(element);
        expect(checked(element)).toEqual([]);
        await click(element, option(element, 'En el inicio'));
        await click(element, part(element, 'back'));
        await click(element, part(element, 'back'));
        await click(element, row(element, KEY));
        await click(element, part(element, 'take-exam'));
        expect(checked(element)).toEqual(['En tu perfil']);
      });

      it.each([
        ['passed', afterPassing()],
        ['failed', afterFailing()],
      ])('leaves it as it is when the first one arrives %s', async (_name, answer) => {
        const { answer: post, waiting } = held();
        const { api, element } = await taking({ ...both, [INVITE_GET]: respond.json(INVITED), [POST]: post });
        await answerAll(element);
        await click(element, part(element, 'send-answers'));
        await toTheOther(element);
        await click(element, option(element, 'En el inicio'));
        waiting[0]?.(respond.json(answer));
        await settle(element);
        expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Invitar a alguien');
        expect(checked(element)).toEqual(['En el inicio']);
        await click(element, part(element, 'send-answers'));
        expect(sent(api.calls)).toHaveLength(1); // no attempt is spent with questions unanswered
        expect(text(part(element, 'exam-error'))).toBe('Preguntas sin responder: 2.');
      });

      it('goes on reading it when the first one arrives before it does', async () => {
        const [post, get] = [held(), held()];
        const { element } = await taking({ ...both, [INVITE_GET]: get.answer, [POST]: post.answer });
        await answerAll(element);
        await click(element, part(element, 'send-answers'));
        await toTheOther(element);
        post.waiting[0]?.(respond.json(afterFailing()));
        await settle(element);
        get.waiting[0]?.(respond.json(INVITED));
        await settle(element);
        expect(parts(element, 'question')).toHaveLength(3);
      });
    });

    it('goes on with the questions, not with how the last attempt went, once some are answered', async () => {
      const { element } = await taking({ [GET]: respond.json(afterFailing()) });
      await click(element, part(element, 'try-again'));
      await click(element, option(element, 'En tu perfil'));
      await click(element, part(element, 'back'));
      await click(element, part(element, 'take-exam'));
      expect(checked(element)).toEqual(['En tu perfil']);
    });

    it('is sent once however often it is pressed, and keeps the answers when it fails', async () => {
      const { answer, waiting } = held();
      const { api, element } = await taking({ [POST]: answer });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toHaveLength(1);
      expect([part(element, 'send-answers')?.getAttribute('aria-disabled'), text(part(element, 'send-answers'))]).toEqual(['true', 'Enviando…']);
      waiting[0]?.(respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'));
      await settle(element);
      expect(text(part(element, 'exam-error'))).toBe('No pudimos confirmar tu sesión en este momento. Inténtalo en unos minutos.');
      expect(checked(element)).toEqual(['En tu perfil', 'Letras', 'Números', 'Falso']);
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toHaveLength(2);
      waiting[1]?.(respond.json(afterPassing()));
      await settle(element);
      expect(text(focused(element))).toBe('Aprobaste el examen');
    });

    it('cannot be changed while it is on its way', async () => {
      const { answer } = held();
      const { element } = await taking({ [POST]: answer });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      await click(element, option(element, 'En el inicio'));
      expect(checked(element)).toEqual(['En tu perfil', 'Letras', 'Números', 'Falso']);
    });

    it('shows what happened when the attempt had been sent already, as from another tab', async () => {
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterFailing())], [POST]: respond.problem(409, 'EXAM_ALREADY_ANSWERED') });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect([part(element, 'exam-news')?.getAttribute('role'), text(part(element, 'exam-news'))]).toEqual(['status', 'Este intento ya se había enviado. Este es su resultado.']);
      expect(text(focused(element))).toBe('No alcanzaste el mínimo para aprobar');
      expect(reads(api.calls, `/v1/me/exams/${KEY}`)).toBe(2);
      await click(element, part(element, 'try-again'));
      expect([text(part(element, 'exam-news')), checked(element)]).toEqual(['', []]);
    });

    it('completes the article too when what had been sent already was enough', async () => {
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterPassing())], [POST]: respond.problem(409, 'EXAM_ALREADY_ANSWERED') });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(focused(element))).toBe('Aprobaste el examen');
      expect(reads(api.calls, '/v1/me/academy')).toBe(2);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
    });

    it('starts over when the exam changed, and keeps the answers to what is asked the same', async () => {
      const rewritten = { ...questions[0], text: '¿Dónde NO se cambia la clave?' };
      const another = { ...questions[2], id: id('4a04'), text: 'Vence cada 90 días.' };
      const { api, element } = await taking({
        [GET]: [respond.json(afterFailing()), respond.json(afterFailing({ number: 3, questions: [rewritten, questions[1], questions[2], another] }))],
        [POST]: [respond.problem(409, 'EXAM_CHANGED'), respond.json(afterPassing())],
      });
      await click(element, part(element, 'try-again'));
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(part(element, 'exam-news'))).toBe('El examen cambió mientras lo respondías. No se envió ni se gastó un intento: revisa tus respuestas.');
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Examen: Cambiar la clave']);
      expect(checked(element)).toEqual(['Letras', 'Números', 'Falso']);
      await click(element, option(element, 'En el inicio'));
      await click(element, parts(element, 'option').at(-1)?.querySelector('input'));
      await click(element, part(element, 'send-answers'));
      expect(sent(api.calls)).toMatchObject([{ number: 2, attempt: 2 }, { number: 3, attempt: 2 }]);
    });

    it('says that no attempt is left when that is why it was refused', async () => {
      const { element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterFailing({ attempt: 1, attemptsLeft: 0, questions: [], nextAttemptAt: DAY }))], [POST]: respond.problem(409, 'EXAM_ATTEMPTS_EXHAUSTED') });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(part(element, 'exam-wait'))).toContain('Ya no te quedan intentos por ahora.');
      expect(focused(element)?.tagName).toBe('H3');
    });

    it('says when it is gone, and when it could not be read', async () => {
      const gone = await taking({ [GET]: respond.problem(404, 'EXAM_NOT_FOUND') });
      expect(text(part(gone.element, 'state'))).toContain('Este examen ya no está disponible.');
      expect(part(gone.element, 'state')?.querySelector('button')).toBeNull();
      await click(gone.element, part(gone.element, 'back'));
      expect(part(gone.element, 'article')).not.toBeNull();
      const { element } = await taking({ [GET]: [respond.problem(500, 'INTERNAL_ERROR'), respond.json(exam())] });
      await click(element, part(element, 'state')?.querySelector('button'));
      expect(parts(element, 'question')).toHaveLength(3);
      const loading = await taking({ [GET]: never });
      expect(part(loading.element, 'skeleton')).not.toBeNull();
      const off = await taking({ [POST]: respond.problem(404, 'EXAM_NOT_FOUND') });
      await answerAll(off.element);
      part(off.element, 'send-answers')?.focus();
      await click(off.element, part(off.element, 'send-answers'));
      expect(text(part(off.element, 'state'))).toContain('Este examen ya no está disponible.');
      expect(text(focused(off.element))).toBe('Examen: Cambiar la clave');
    });

    it('does not put an older answer over how the attempt went', async () => {
      const [sending, reading] = [held(), held()];
      const { element } = await taking({ [GET]: [respond.json(exam()), reading.answer], [POST]: sending.answer });
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      await click(element, part(element, 'back'));
      await click(element, part(element, 'take-exam')); // read again while the answers are on their way
      sending.waiting[0]?.(respond.json(afterFailing()));
      await settle(element);
      reading.waiting[0]?.(respond.json(exam()));
      await settle(element);
      expect(text(part(element, 'exam-score'))).toBe('Respuestas correctas: 2 de 3. Mínimo para aprobar: 3.');
    });

    it('does not take the focus from who went on with the page, nor shows itself to who left it', async () => {
      const { answer, waiting } = held();
      const { element } = await taking({ [POST]: answer });
      const outside = document.createElement('button');
      document.body.append(outside);
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      outside.focus();
      waiting[0]?.(respond.json(afterFailing()));
      await settle(element);
      expect(document.activeElement).toBe(outside);
      expect(part(element, 'exam-result')).not.toBeNull();
      const left = held();
      const other = await taking({ [POST]: left.answer });
      await answerAll(other.element);
      await click(other.element, part(other.element, 'send-answers'));
      await click(other.element, part(other.element, 'back'));
      left.waiting[0]?.(respond.json(afterPassing()));
      await settle(other.element);
      expect(part(other.element, 'exam-result')).toBeNull();
      expect(text(part(other.element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
    });

    it('leaves with its article, when the page opens another or none', async () => {
      const { element } = await taking();
      element.articleId = INVITE;
      await settle(element);
      expect(text(part(element, 'article')?.querySelector('h2'))).toBe('Invitar a alguien');
      element.articleId = KEY;
      await settle(element);
      expect(part(element, 'send-answers')).toBeNull();
      await click(element, part(element, 'take-exam'));
      element.articleId = undefined;
      await settle(element);
      expect([part(element, 'send-answers'), text(shadow(element).querySelector('h2'))]).toEqual([null, 'Academia Obralia']);
    });

    it('tells what was chosen to nobody but the API: not in an address, not in an event, not in an attribute', async () => {
      const { api, element } = await academy({ [POST]: respond.json(afterFailing()) });
      const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
      await click(element, row(element, KEY));
      await click(element, part(element, 'take-exam'));
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(events).toHaveLength(1);
      expect(api.calls.filter(({ path }) => path.includes(PROFILE) || path.includes('FALSE'))).toEqual([]);
      expect([...element.attributes].map(({ value }) => value).join(' ')).not.toContain(PROFILE);
      expect([window.location.href, JSON.stringify({ ...window.localStorage }), JSON.stringify({ ...window.sessionStorage })].join(' ')).not.toContain(PROFILE);
    });

    it('forgets what was chosen when another person signs in', async () => {
      const { element } = await taking();
      await click(element, option(element, 'En tu perfil'));
      element.getToken = () => 'token-of-somebody-else';
      await settle(element);
      expect([part(element, 'send-answers'), part(element, 'article') === null]).toEqual([null, false]); // the article stays, read again
      await click(element, part(element, 'take-exam'));
      expect(checked(element)).toEqual([]);
    });
  });

  describe('of a path', () => {
    const summary = (overrides: object = {}) => ({ id: PATH, title: 'Primeros pasos', description: 'El primer día.', articleCount: 2, completedCount: 0, finishedAt: null, exam: offer, ...overrides });
    const path = (completions: ReadonlyArray<object | null>, overrides: object = {}) => ({
      id: PATH,
      title: 'Primeros pasos',
      description: 'El primer día.',
      completedCount: completions.filter((completion) => completion !== null).length,
      finishedAt: null,
      exam: offer,
      articles: [offered(KEY, 'Cambiar la clave', completions[0]), offered(INVITE, 'Invitar a alguien', completions[1])],
      ...overrides,
    });
    const PATH_GET = `GET /v1/me/learning-paths/${PATH}`;
    const pathExam = (overrides: object = {}) => exam({ id: PATH, kind: 'PATH', title: 'Primeros pasos', ...overrides });
    const missed = [{ text: '¿Quién invita?', article: { id: INVITE, title: 'Invitar a alguien' } }, { text: '¿Y cuándo?', article: null }];
    const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
      const mounted = await academy({
        'GET /v1/me/academy': respond.json(home({ paths: [summary()] })),
        [`GET /v1/me/articles/${KEY}`]: respond.json(article({ exam: null })),
        [PATH_GET]: respond.json(path([null, null])),
        [`GET /v1/me/exams/${PATH}`]: respond.json(pathExam()),
        ...overrides,
      });
      await click(mounted.element, part(mounted.element, 'path-button'));
      return mounted;
    };

    it('is counted with its articles, and is the last of its steps', async () => {
      const { element } = await opened();
      expect(text(part(element, 'path-progress'))).toBe('2 artículos y un examen');
      expect([...(part(element, 'path-articles')?.querySelectorAll('ol > li') ?? [])].map(text)).toEqual([
        '1 Cambiar la clave Los pasos para cambiarla.',
        '2 Invitar a alguien Los pasos para cambiarla.',
        '3 Examen 3 preguntas. Se aprueba con el 80 % de respuestas correctas.',
      ]);
      expect(text(part(element, 'path-continue'))).toBe('Empezar');
      await click(element, part(element, 'path-exam')); // the order guides, it does not block
      expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Primeros pasos');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'path-exam'));
    });

    it('says how many articles are left, not what the path has, to who passed it before any of them', async () => {
      const passedFirst = { exam: passedOffer };
      const { element } = await opened({ 'GET /v1/me/academy': respond.json(home({ paths: [summary(passedFirst)] })), [PATH_GET]: respond.json(path([null, null], passedFirst)) });
      expect(text(part(element, 'path-progress'))).toBe('0 de 2 artículos');
      expect(text(part(element, 'path-continue'))).toBe('Continuar');
      await click(element, part(element, 'back'));
      expect(text(part(element, 'path-button'))).toContain('0 de 2 artículos');
    });

    it('is what is left once its articles are completed', async () => {
      const { api, element } = await opened({ 'GET /v1/me/academy': respond.json(home({ paths: [summary({ completedCount: 2 })] })), [PATH_GET]: respond.json(path([read, read])) });
      expect(text(part(element, 'path-progress'))).toBe('Falta el examen');
      expect(text(part(element, 'path-continue'))).toBe('Hacer el examen');
      await click(element, part(element, 'path-continue'));
      expect(reads(api.calls, `/v1/me/exams/${PATH}`)).toBe(1);
      expect(text(focused(element))).toBe('Examen: Primeros pasos');
    });

    it('comes after the last article of the path', async () => {
      const { element } = await opened({ [PATH_GET]: [respond.json(path([read, null])), respond.json(path([read, read]))], [`PUT /v1/me/articles/${INVITE}/completion`]: respond.json(read) });
      await click(element, row(element, INVITE));
      expect(part(element, 'next')?.textContent).toContain('Examen de la ruta');
      await click(element, part(element, 'complete'));
      expect(text(part(element, 'next'))).toBe('Siguiente: Examen de la ruta');
      expect(part(element, 'next')?.classList.contains('action')).toBe(true);
      await click(element, part(element, 'next'));
      expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Primeros pasos');
      expect(text(part(element, 'back'))).toBe('Volver a Primeros pasos');
    });

    it('leads from what was missed to the article where it is reviewed', async () => {
      const { element } = await opened({ [`GET /v1/me/exams/${PATH}`]: respond.json(pathExam({ attempt: 2, attemptsLeft: 2, last: { ...failed, missed } })) });
      await click(element, part(element, 'path-exam'));
      expect(parts(element, 'missed').map(text)).toEqual(['¿Quién invita? Repasar en Invitar a alguien', '¿Y cuándo?']);
      await click(element, part(element, 'review'));
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Invitar a alguien']);
      expect(element.articleId).toBe(INVITE);
      await click(element, part(element, 'back'));
      expect(text(shadow(element).querySelector('h2'))).toBe('Primeros pasos');
      expect(focused(element)).toBe(row(element, INVITE));
    });

    it('finishes the path once passed, says so and leads back to it', async () => {
      const finished = path([read, read], { finishedAt: DAY, exam: passedOffer });
      const { element } = await opened({ [PATH_GET]: [respond.json(path([read, read])), respond.json(finished)], [`POST /v1/me/exams/${PATH}/attempts`]: respond.json(afterPassing({ id: PATH, kind: 'PATH', title: 'Primeros pasos' })) });
      await click(element, part(element, 'path-exam'));
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(focused(element))).toBe('Aprobaste el examen');
      expect(text(part(element, 'path-done'))).toBe('Completaste la ruta «Primeros pasos».');
      await click(element, part(element, 'to-path'));
      expect(text(part(element, 'path-progress'))).toBe('Completada el 3 ene 2027');
      expect(part(element, 'path-continue')).toBeNull();
      expect(text(part(element, 'path-exam'))).toBe('Examen 3 preguntas. Se aprueba con el 80 % de respuestas correctas. Aprobado');
    });

    it('leads on to what is left when it is passed before the articles', async () => {
      const { element } = await opened({ [`POST /v1/me/exams/${PATH}/attempts`]: respond.json(afterPassing({ id: PATH, kind: 'PATH', title: 'Primeros pasos' })), [PATH_GET]: [respond.json(path([read, null])), respond.json(path([read, null], { exam: passedOffer }))] });
      await click(element, part(element, 'path-exam'));
      await answerAll(element);
      await click(element, part(element, 'send-answers'));
      expect(text(part(element, 'next'))).toBe('Siguiente: Invitar a alguien');
      await click(element, part(element, 'next'));
      expect(text(focused(element))).toBe('Invitar a alguien');
      expect(part(element, 'next')).toBeNull(); // it is the last thing left
    });

    it('reads nothing else again to look at one that was passed', async () => {
      const { api, element } = await opened({ [PATH_GET]: respond.json(path([read, read], { finishedAt: DAY, exam: passedOffer })), [`GET /v1/me/exams/${PATH}`]: respond.json(afterPassing({ id: PATH, kind: 'PATH', title: 'Primeros pasos' })) });
      await click(element, part(element, 'path-exam'));
      expect(text(part(element, 'exam-result')?.querySelector('h3'))).toBe('Aprobaste el examen');
      expect([reads(api.calls, '/v1/me/academy'), reads(api.calls, `/v1/me/learning-paths/${PATH}`)]).toEqual([1, 1]);
    });

    it('says it was passed, as in another tab, to who had not seen it', async () => {
      const { api, element } = await reading({ [GET]: respond.json(afterPassing()) });
      await click(element, part(element, 'take-exam'));
      expect(reads(api.calls, '/v1/me/academy')).toBe(2);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
    });

    it('is not asked of who finished the path before it had one, though they may take it', async () => {
      const { element } = await opened({ [PATH_GET]: respond.json(path([read, read], { finishedAt: DAY })) });
      expect(text(part(element, 'path-progress'))).toBe('Completada el 3 ene 2027');
      expect(part(element, 'path-continue')).toBeNull();
      expect(part(element, 'path-exam')).not.toBeNull();
    });
  });
});
