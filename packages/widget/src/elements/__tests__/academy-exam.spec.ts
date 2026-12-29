import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { formatDayTime } from '../../format/dates.js';
import { click, focused, held, mount, never, part, parts, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, COURSE, ACCESS] = [id('1e01'), id('1e02'), id('3a01'), id('2a01')];
const [WHERE, WHICH, SAFE] = [id('4a01'), id('4a02'), id('4a03')];
const [PROFILE, HOME, LETTERS, NUMBERS, NAME] = [id('5a01'), id('5a02'), id('5a03'), id('5a04'), id('5a05')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const offer = { questionCount: 3, passMark: 80, passedAt: null as string | null };
const passedOffer = { ...offer, passedAt: DAY };
const offered = (articleId = KEY, title = 'Cambiar la clave', completion: object | null = null) => ({ id: articleId, title, summary: 'Los pasos para cambiarla.', language: 'es', minutes: 2, completion });
const article = (overrides: object = {}) => ({ ...offered(), text: 'Abre tu perfil.', number: 4, exam: offer, videos: [], ...overrides });
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', courses: [], current: null, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 2 }], learningPaths: [], certificateCount: 0, companyProgress: false, ...overrides });
const topic = (...articles: readonly object[]) => ({ id: ACCESS, label: 'Acceso', topics: [], articles });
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

const TOPIC = `GET /v1/me/academy/sections/${ACCESS}`;
const GET = `GET /v1/me/exams/${KEY}`;
const POST = `POST /v1/me/exams/${KEY}/attempts`;

/** ADR-0170 §6: the exam, inside the academy. */
describe('<tasuke-academy>: the exam', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const row = (element: Element, articleId: string) => shadow(element).querySelector<HTMLElement>(`[data-article="${articleId}"]`);
  const sent = (calls: readonly StubbedCall[]) => calls.filter(({ method }) => method === 'POST').map(({ body }) => body);
  const reads = (calls: readonly StubbedCall[], path: string) => calls.filter((call) => call.method === 'GET' && call.path === path).length;
  const option = (element: Element, label: string) => parts(element, 'option').find((candidate) => text(candidate) === label)?.querySelector('input') ?? null;
  const checked = (element: Element) => parts(element, 'option').filter((candidate) => candidate.querySelector('input')?.checked === true).map(text);
  const choose = async (element: TasukeAcademy, ...labels: readonly string[]) => {
    for (const label of labels) await click(element, option(element, label));
  };
  /** «Siguiente», or «Revisar respuestas» in the last question and in one that is put right. */
  const onwards = (element: TasukeAcademy) => click(element, part(element, 'next-question'));
  const send = (element: TasukeAcademy) => click(element, part(element, 'send-answers'));
  /** Answers the three questions, from the first one, and stays in the review of what was answered. */
  const answerAll = async (element: TasukeAcademy) => {
    await choose(element, 'En tu perfil');
    await onwards(element);
    await choose(element, 'Letras', 'Números');
    await onwards(element);
    await choose(element, 'Falso');
    await onwards(element);
  };
  /** The question on screen, or the title of the review. */
  const heading = (element: Element) => shadow(element).getElementById('exam-step');
  const onScreen = (element: Element) => [text(part(element, 'question-place')), text(heading(element))];
  const answers = (element: Element) => parts(element, 'answer').map(text);
  /** The questions beside the one on screen; the one that is, between brackets. */
  const steps = (element: Element) => parts(element, 'exam-step').map((step) => (step.getAttribute('aria-current') === 'step' ? `[${text(step)}]` : text(step)));
  /** What comes after an exam that was not passed: each step, whether it is the first one, and how much its button weighs. */
  const plan = (element: Element) => [...(part(element, 'exam-result')?.querySelectorAll('ol > li') ?? [])].map((step) => [text(step), step.getAttribute('aria-current'), step.querySelector('button')?.className ?? null]);
  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home()),
    [TOPIC]: respond.json(topic(offered(), offered(INVITE, 'Invitar a alguien'))),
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
  /** From the home to an article, through its topic. */
  const openFromTopic = async (element: TasukeAcademy, articleId = KEY) => {
    await click(element, part(element, 'topic-button'));
    await click(element, row(element, articleId));
  };
  /** With the article open. */
  const reading = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await academy(overrides, attributes);
    await openFromTopic(mounted.element);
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
      expect([parts(element, 'crumb').map(text), text(part(element, 'crumbs')?.querySelector('[aria-current]'))]).toEqual([['Academia', 'Cambiar la clave'], 'Examen']);
      expect(text(part(element, 'exam-about'))).toBe('Se aprueba con 3 de 3. Te quedan 3 intentos hoy.');
      expect(text(part(element, 'exam-note'))).toBe('El equipo del producto y tu empresa pueden ver qué completaste y qué aprobaste. Solo el equipo ve cuántos intentos hiciste.');
      await answerAll(element);
      expect(part(element, 'send-answers')?.getAttribute('aria-describedby')).toBe(part(element, 'exam-note')?.id);
      const last = await taking({ [GET]: respond.json(exam({ attemptsLeft: 1 })) });
      expect(text(part(last.element, 'exam-about'))).toBe('Se aprueba con 3 de 3. Te queda 1 intento hoy.');
    });

    it('asks one question at a time, the way its kind is answered, with nothing chosen', async () => {
      const { element } = await taking();
      const asked = () => ({ on: onScreen(element), kinds: parts(element, 'option').map((one) => one.querySelector('input')?.type), options: parts(element, 'option').map(text), hint: text(part(element, 'question')?.querySelector('.hint')) });
      const seen = [asked()];
      while (seen.length < 3) {
        await onwards(element); // no answer is asked for to go on
        expect(focused(element)).toBe(heading(element));
        seen.push(asked());
      }
      expect(seen).toEqual([
        { on: ['Pregunta 1 de 3', '¿Dónde se cambia la clave?'], kinds: ['radio', 'radio'], options: ['En tu perfil', 'En el inicio'], hint: '' },
        { on: ['Pregunta 2 de 3', '¿Qué puede llevar?'], kinds: ['checkbox', 'checkbox', 'checkbox'], options: ['Letras', 'Números', 'Tu nombre completo'], hint: 'Puede haber más de una respuesta correcta.' },
        { on: ['Pregunta 3 de 3', 'Se puede compartir.'], kinds: ['radio', 'radio'], options: ['Verdadero', 'Falso'], hint: '' },
      ]);
      expect(checked(element)).toEqual([]);
      const group = shadow(element).querySelector('fieldset');
      expect(group?.getAttribute('aria-labelledby')?.split(' ').map((one) => text(shadow(element).getElementById(one)))).toEqual(['Pregunta 3 de 3', 'Se puede compartir.']);
    });

    it('goes back to the question before, and from the last one on to the review', async () => {
      const { element } = await taking();
      expect([part(element, 'previous-question'), text(part(element, 'next-question'))]).toEqual([null, 'Siguiente']);
      await onwards(element);
      await onwards(element);
      expect([text(part(element, 'previous-question')), text(part(element, 'next-question'))]).toEqual(['Anterior', 'Revisar respuestas']);
      await onwards(element);
      expect([onScreen(element), focused(element)]).toEqual([['0 de 3 respondidas', 'Revisa tus respuestas'], heading(element)]);
      expect([part(element, 'question'), part(element, 'next-question'), text(part(element, 'send-answers'))]).toEqual([null, null, 'Enviar respuestas']);
      await click(element, part(element, 'previous-question'));
      expect([onScreen(element)[0], focused(element)]).toEqual(['Pregunta 3 de 3', heading(element)]);
      await click(element, part(element, 'previous-question'));
      expect(onScreen(element)[0]).toBe('Pregunta 2 de 3');
    });

    it('says beside the question which ones have an answer, and leads to any of them', async () => {
      const { element } = await taking();
      expect(steps(element)).toEqual(['[1 Pregunta 1]', '2 Pregunta 2', '3 Pregunta 3', 'Revisar y enviar']);
      await choose(element, 'En tu perfil');
      await onwards(element);
      expect(steps(element)).toEqual(['Pregunta 1, respondida', '[2 Pregunta 2]', '3 Pregunta 3', 'Revisar y enviar']);
      await click(element, parts(element, 'exam-step')[2]);
      expect([onScreen(element)[0], focused(element)]).toEqual(['Pregunta 3 de 3', heading(element)]);
      await click(element, parts(element, 'exam-step')[3]);
      expect([onScreen(element)[0], steps(element).at(-1)]).toEqual(['1 de 3 respondidas', '[Revisar y enviar]']);
      await click(element, parts(element, 'exam-step')[0]);
      expect([checked(element), text(part(element, 'next-question'))]).toEqual([['En tu perfil'], 'Siguiente']);
    });

    it('shows every answer before it is sent, and leads to the one to put right and back', async () => {
      const { element } = await taking();
      await answerAll(element);
      expect(onScreen(element)).toEqual(['3 de 3 respondidas', 'Revisa tus respuestas']);
      expect(answers(element)).toEqual(['¿Dónde se cambia la clave? En tu perfil', '¿Qué puede llevar? Letras · Números', 'Se puede compartir. Falso']);
      await click(element, parts(element, 'answer')[0]);
      expect([onScreen(element)[0], focused(element), text(part(element, 'next-question'))]).toEqual(['Pregunta 1 de 3', heading(element), 'Revisar respuestas']);
      await choose(element, 'En el inicio');
      await onwards(element);
      expect(answers(element)[0]).toBe('¿Dónde se cambia la clave? En el inicio');
    });

    it('takes two quick presses as one, whatever the first one put under the second', async () => {
      const { element } = await taking();
      const press = async (target: Element | null | undefined, detail: number) => {
        target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail }));
        await settle(element);
      };
      await press(part(element, 'next-question'), 1);
      await press(part(element, 'next-question'), 2);
      expect(onScreen(element)[0]).toBe('Pregunta 2 de 3');
      await press(option(element, 'Letras'), 2);
      expect(checked(element)).toEqual([]);
      await press(option(element, 'Letras'), 1);
      expect(checked(element)).toEqual(['Letras']);
      await onwards(element);
      await press(part(element, 'previous-question'), 1);
      await press(part(element, 'previous-question'), 2);
      expect(onScreen(element)[0]).toBe('Pregunta 2 de 3');
    });

    it('sends what was chosen, for the exam and the attempt it was told', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()) });
      await choose(element, 'En el inicio', 'En tu perfil');
      await onwards(element);
      await choose(element, 'Tu nombre completo', 'Letras', 'Números', 'Tu nombre completo'); // it was not
      await onwards(element);
      await choose(element, 'Falso');
      await onwards(element);
      await send(element);
      expect(sent(api.calls)).toEqual([
        { number: 2, attempt: 1, answers: [{ questionId: WHERE, chosen: [PROFILE] }, { questionId: WHICH, chosen: [LETTERS, NUMBERS] }, { questionId: SAFE, chosen: ['FALSE'] }] },
      ]);
    });

    it('says which questions have no answer, and spends no attempt', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()) });
      await choose(element, 'En tu perfil');
      await onwards(element);
      await onwards(element);
      await onwards(element);
      expect(onScreen(element)[0]).toBe('1 de 3 respondidas');
      expect(answers(element)).toEqual(['¿Dónde se cambia la clave? En tu perfil', '2 ¿Qué puede llevar? Falta responder esta pregunta.', '3 Se puede compartir. Falta responder esta pregunta.']);
      expect(part(element, 'exam-error')).toBeNull();
      await send(element);
      expect(sent(api.calls)).toEqual([]);
      expect([part(element, 'exam-error')?.getAttribute('role'), text(part(element, 'exam-error'))]).toEqual(['alert', 'Preguntas sin responder: 2.']);
      expect(focused(element)).toBe(parts(element, 'answer')[1]);
      await click(element, parts(element, 'answer')[1]);
      expect([text(heading(element)), part(element, 'exam-error')]).toEqual(['¿Qué puede llevar?', null]);
      await choose(element, 'Letras');
      await onwards(element);
      expect(answers(element).filter((answer) => answer.includes('Falta responder'))).toHaveLength(1);
      await send(element);
      expect([text(part(element, 'exam-error')), focused(element)]).toEqual(['Preguntas sin responder: 1.', parts(element, 'answer')[2]]);
    });

    it('makes a plan of what was missed when it was not enough', async () => {
      const { element } = await taking({ [POST]: respond.json(afterFailing()) });
      await answerAll(element);
      await send(element);
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Estás a una respuesta de aprobar']);
      expect(text(part(element, 'exam-score'))).toBe('2 de 3 correctas. Se aprueba con 3. Repasa y vuelve: hoy te quedan 2 intentos.');
      expect(plan(element)).toEqual([
        ['1 Repasa «Cambiar la clave» Fallaste: ¿Qué puede llevar? Abrir', 'step', 'action'],
        ['2 Haz el examen otra vez Puedes hacerlo ahora mismo, aunque no repases. Intentar de nuevo', null, 'secondary'],
      ]);
      expect(parts(element, 'missed').map(text)).toEqual(['¿Qué puede llevar?']);
      expect([part(element, 'question'), part(element, 'exam-about'), part(element, 'exam-wait')]).toEqual([null, null, null]);
      const review = part(element, 'review');
      expect(review?.getAttribute('aria-labelledby')?.split(' ').map((one) => text(shadow(element).getElementById(one)))).toEqual(['Abrir', 'Repasa «Cambiar la clave»']);
      await click(element, review);
      expect(text(focused(element))).toBe('Hacer el examen');
      expect(part(element, 'article')).not.toBeNull();
    });

    it.each([
      ['2 respuestas', 'te queda 1 intento', { attemptsLeft: 1, last: { ...failed, right: 1 } }],
      ['3 respuestas', 'te quedan 2 intentos', { attemptsLeft: 2, last: { ...failed, right: 0 } }],
    ])('says it was %s away from passing, and that today %s', async (away, left, how) => {
      const { element } = await taking({ [GET]: respond.json(afterFailing(how)) });
      expect(text(part(element, 'exam-result')?.querySelector('h2'))).toBe(`Estás a ${away} de aprobar`);
      expect(text(part(element, 'exam-score'))).toContain(`Repasa y vuelve: hoy ${left}.`);
    });

    it('is tried again with nothing chosen, from the first question', async () => {
      const { api, element } = await taking({ [POST]: [respond.json(afterFailing()), respond.json(afterPassing({ attempt: 3 }))] });
      await answerAll(element);
      await send(element);
      await click(element, part(element, 'try-again'));
      expect([onScreen(element)[0], focused(element), checked(element)]).toEqual(['Pregunta 1 de 3', heading(element), []]);
      expect(part(element, 'exam-result')).toBeNull();
      await answerAll(element);
      await send(element);
      expect(sent(api.calls)).toMatchObject([{ attempt: 1 }, { attempt: 2 }]);
    });

    it('says when they have another attempt once none is left', async () => {
      const nextAttemptAt = '2027-01-04T15:30:00.000Z';
      const { element } = await taking({ [GET]: respond.json(afterFailing({ attemptsLeft: 0, questions: [], nextAttemptAt })) });
      expect(text(part(element, 'exam-score'))).toBe('2 de 3 correctas. Se aprueba con 3. Ya no te quedan intentos por ahora.');
      expect(text(part(element, 'exam-wait'))).toBe(`Tendrás otro intento el ${formatDayTime(nextAttemptAt, 'es')}.`);
      expect([part(element, 'try-again'), part(element, 'send-answers')]).toEqual([null, null]);
      expect(parts(element, 'missed')).toHaveLength(1);
      expect(part(element, 'review')?.className).toBe('action');
    });

    it('shows how the last attempt went to who comes back, before the questions, with the focus on it', async () => {
      const { element } = await taking({ [GET]: respond.json(afterFailing()) });
      expect(text(focused(element))).toBe('Estás a una respuesta de aprobar');
      expect([shadow(element).querySelectorAll('h2').length, part(element, 'question')]).toEqual([1, null]);
    });

    it('leads home from its crumbs', async () => {
      const { element } = await taking();
      await click(element, parts(element, 'crumb')[0]);
      expect([text(focused(element)), part(element, 'question')]).toEqual(['¿Qué necesitas resolver?', null]);
    });

    it('once passed says so, completes the article and is said in the lists', async () => {
      const { api, element } = await taking({ [POST]: respond.json(afterPassing()), [TOPIC]: [respond.json(topic(offered())), respond.json(topic(offered(KEY, 'Cambiar la clave', read)))] });
      await answerAll(element);
      await send(element);
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Aprobaste el examen']);
      expect(text(part(element, 'exam-score'))).toBe('Aprobado el 3 ene 2027. 3 de 3 correctas.');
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
      await send(element);
      expect(text(part(element, 'exam-result')?.querySelector('h2'))).toBe('Aprobaste el examen');
      expect(text(part(element, 'exam-result')?.querySelector('h3'))).toBe('Para repasar');
      expect(parts(element, 'missed').map(text)).toEqual(['¿Qué puede llevar?']);
      expect([plan(element), part(element, 'review')?.className]).toEqual([[], 'secondary']);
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
      expect(api.calls.filter(({ path }) => path.endsWith('/completion')).map(({ body }) => body)).toEqual([{ number: 6, language: 'es' }]);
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
      const said = (of: Element | null | undefined) => of?.closest('[lang]')?.getAttribute('lang');
      expect(text(shadow(element).querySelector('h2'))).toBe('You are one answer away from passing');
      expect(text(part(element, 'exam-score'))).toBe('2 of 3 correct. You pass with 3. Review and come back: you have 2 attempts left today.');
      expect(parts(element, 'missed').map(said)).toEqual(['es']);
      await click(element, part(element, 'try-again'));
      expect([text(shadow(element).querySelector('h2')), shadow(element).querySelector('h2 [lang]')?.getAttribute('lang')]).toEqual(['Exam: Cambiar la clave', 'es']);
      expect([heading(element), option(element, 'En tu perfil')].map(said)).toEqual(['es', 'es']);
      await onwards(element);
      const hint = part(element, 'question')?.querySelector('.hint');
      expect([text(hint), said(hint) ?? 'en']).toEqual(['There may be more than one correct answer.', 'en']);
      await onwards(element);
      expect(parts(element, 'option').map((one) => [text(one), said(one)])).toEqual([['Verdadero', 'es'], ['Falso', 'es']]); // part of the exam, which came in Spanish (ADR-0172 §6)
      await onwards(element);
      expect(answers(element)[2]).toBe('3 Se puede compartir. This question has no answer yet.');
    });
  });

  describe('its buttons and what floats over the page', () => {
    const lift = () => document.documentElement.style.getPropertyValue('--_tasuke-bottom-bar');
    /** Where the academy is narrow they stick to the foot of the window; where it is wide they are in the card of the question. */
    const placed = (position: string) => {
      const computed = window.getComputedStyle.bind(window);
      vi.stubGlobal('getComputedStyle', (of: Element) => (of.classList.contains('exam-moves') ? { position } : computed(of)));
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const [bar, bottom] = [this.classList.contains('exam-moves'), window.innerHeight];
        return { top: bar ? bottom - 70 : 0, bottom: bar ? bottom : 0, height: bar ? 70 : 0, width: bar ? 300 : 0, left: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) };
      });
    };
    afterEach(() => vi.restoreAllMocks());

    it('tells it how much they take of the foot of the window, until they go', async () => {
      placed('sticky');
      const { element } = await taking();
      expect(lift()).toBe('70px');
      await click(element, part(element, 'back'));
      expect(lift()).toBe('');
    });

    it('tells it nothing where they do not stick', async () => {
      placed('static');
      await taking();
      expect(lift()).toBe('');
    });
  });

  describe('while it is answered', () => {
    it('keeps what was chosen for who goes back to the article, however the questions come the second time, and goes on where they left', async () => {
      const again = exam({ questions: [questions[2], questions[1], questions[0]] });
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(again)] });
      await choose(element, 'En tu perfil');
      await onwards(element);
      await choose(element, 'Números');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'take-exam'));
      await click(element, part(element, 'take-exam'));
      expect(reads(api.calls, `/v1/me/exams/${KEY}`)).toBe(2);
      expect(onScreen(element)).toEqual(['Pregunta 1 de 3', 'Se puede compartir.']); // the one without an answer
      expect(steps(element)).toEqual(['[1 Pregunta 1]', 'Pregunta 2, respondida', 'Pregunta 3, respondida', 'Revisar y enviar']);
      await onwards(element);
      expect(checked(element)).toEqual(['Números']);
      await onwards(element);
      expect(checked(element)).toEqual(['En tu perfil']);
    });

    it('goes on with the review once every question has its answer', async () => {
      const { element } = await taking();
      await answerAll(element);
      await click(element, part(element, 'back'));
      await click(element, part(element, 'take-exam'));
      expect([onScreen(element), text(focused(element))]).toEqual([['3 de 3 respondidas', 'Revisa tus respuestas'], 'Examen: Cambiar la clave']);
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
        expect(steps(element)[0]).toBe('Pregunta 1, respondida');
        await click(element, parts(element, 'exam-step')[0]);
        expect(checked(element)).toEqual(['En tu perfil']);
      });

      it.each([
        ['passed', afterPassing()],
        ['failed', afterFailing()],
      ])('leaves it as it is when the first one arrives %s', async (_name, answer) => {
        const { answer: post, waiting } = held();
        const { api, element } = await taking({ ...both, [INVITE_GET]: respond.json(INVITED), [POST]: post });
        await answerAll(element);
        await send(element);
        await toTheOther(element);
        await click(element, option(element, 'En el inicio'));
        waiting[0]?.(respond.json(answer));
        await settle(element);
        expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Invitar a alguien');
        expect(checked(element)).toEqual(['En el inicio']);
        await click(element, parts(element, 'exam-step')[3]);
        await send(element);
        expect(sent(api.calls)).toHaveLength(1); // no attempt is spent with questions unanswered
        expect(text(part(element, 'exam-error'))).toBe('Preguntas sin responder: 2.');
      });

      it('goes on reading it when the first one arrives before it does', async () => {
        const [post, get] = [held(), held()];
        const { element } = await taking({ ...both, [INVITE_GET]: get.answer, [POST]: post.answer });
        await answerAll(element);
        await send(element);
        await toTheOther(element);
        post.waiting[0]?.(respond.json(afterFailing()));
        await settle(element);
        get.waiting[0]?.(respond.json(INVITED));
        await settle(element);
        expect(onScreen(element)).toEqual(['Pregunta 1 de 3', '¿Dónde se cambia la clave?']);
      });
    });

    it('goes on with the questions, not with how the last attempt went, once some are answered', async () => {
      const { element } = await taking({ [GET]: respond.json(afterFailing()) });
      await click(element, part(element, 'try-again'));
      await click(element, option(element, 'En tu perfil'));
      await click(element, part(element, 'back'));
      await click(element, part(element, 'take-exam'));
      expect([onScreen(element)[0], steps(element)[0]]).toEqual(['Pregunta 2 de 3', 'Pregunta 1, respondida']);
    });

    it('is sent once however often it is pressed, and keeps the answers when it fails', async () => {
      const { answer, waiting } = held();
      const { api, element } = await taking({ [POST]: answer });
      await answerAll(element);
      await send(element);
      await send(element);
      expect(sent(api.calls)).toHaveLength(1);
      expect([part(element, 'send-answers')?.getAttribute('aria-disabled'), text(part(element, 'send-answers'))]).toEqual(['true', 'Enviando…']);
      waiting[0]?.(respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'));
      await settle(element);
      expect(text(part(element, 'exam-error'))).toBe('No pudimos confirmar tu sesión en este momento. Inténtalo en unos minutos.');
      expect(answers(element)).toEqual(['¿Dónde se cambia la clave? En tu perfil', '¿Qué puede llevar? Letras · Números', 'Se puede compartir. Falso']);
      await send(element);
      expect(sent(api.calls)).toHaveLength(2);
      waiting[1]?.(respond.json(afterPassing()));
      await settle(element);
      expect(text(focused(element))).toBe('Aprobaste el examen');
    });

    it('cannot be changed while it is on its way', async () => {
      const { answer } = held();
      const { element } = await taking({ [POST]: answer });
      await answerAll(element);
      await send(element);
      const ways = [...parts(element, 'answer'), ...parts(element, 'exam-step'), part(element, 'previous-question')];
      expect(ways.map((way) => way?.getAttribute('aria-disabled'))).toEqual(ways.map(() => 'true'));
      for (const way of ways) await click(element, way);
      expect(text(heading(element))).toBe('Revisa tus respuestas');
    });

    it('shows what happened when the attempt had been sent already, as from another tab', async () => {
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterFailing())], [POST]: respond.problem(409, 'EXAM_ALREADY_ANSWERED') });
      await answerAll(element);
      await send(element);
      expect([part(element, 'exam-news')?.getAttribute('role'), text(part(element, 'exam-news'))]).toEqual(['status', 'Este intento ya se había enviado. Este es su resultado.']);
      expect(text(focused(element))).toBe('Estás a una respuesta de aprobar');
      expect(reads(api.calls, `/v1/me/exams/${KEY}`)).toBe(2);
      await click(element, part(element, 'try-again'));
      expect([text(part(element, 'exam-news')), checked(element)]).toEqual(['', []]);
    });

    it('completes the article too when what had been sent already was enough', async () => {
      const { api, element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterPassing())], [POST]: respond.problem(409, 'EXAM_ALREADY_ANSWERED') });
      await answerAll(element);
      await send(element);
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
      await send(element);
      expect(text(part(element, 'exam-news'))).toBe('El examen cambió mientras lo respondías. No se envió ni se gastó un intento: revisa tus respuestas.');
      expect([onScreen(element), focused(element)]).toEqual([['Pregunta 1 de 4', '¿Dónde NO se cambia la clave?'], heading(element)]);
      expect(checked(element)).toEqual([]);
      expect(steps(element)).toEqual(['[1 Pregunta 1]', 'Pregunta 2, respondida', 'Pregunta 3, respondida', '4 Pregunta 4', 'Revisar y enviar']);
      await choose(element, 'En el inicio');
      await click(element, parts(element, 'exam-step')[3]);
      expect(text(part(element, 'exam-news'))).toBe('');
      await choose(element, 'Verdadero');
      await onwards(element);
      expect(answers(element)).toEqual(['¿Dónde NO se cambia la clave? En el inicio', '¿Qué puede llevar? Letras · Números', 'Se puede compartir. Falso', 'Vence cada 90 días. Verdadero']);
      await send(element);
      expect(sent(api.calls)).toMatchObject([{ number: 2, attempt: 2 }, { number: 3, attempt: 2 }]);
    });

    it('says that no attempt is left when that is why it was refused', async () => {
      const { element } = await taking({ [GET]: [respond.json(exam()), respond.json(afterFailing({ attempt: 1, attemptsLeft: 0, questions: [], nextAttemptAt: DAY }))], [POST]: respond.problem(409, 'EXAM_ATTEMPTS_EXHAUSTED') });
      await answerAll(element);
      await send(element);
      expect(text(part(element, 'exam-news'))).toBe('No se envió porque ya no te quedan intentos.');
      expect(text(part(element, 'exam-wait'))).toContain('Tendrás otro intento el ');
      expect(focused(element)?.id).toBe('exam-result');
    });

    it('says when it is gone, and when it could not be read', async () => {
      const gone = await taking({ [GET]: respond.problem(404, 'EXAM_NOT_FOUND') });
      expect(text(part(gone.element, 'state'))).toContain('Este examen ya no está disponible.');
      expect(part(gone.element, 'state')?.querySelector('button')).toBeNull();
      await click(gone.element, part(gone.element, 'back'));
      expect(part(gone.element, 'article')).not.toBeNull();
      const { element } = await taking({ [GET]: [respond.problem(500, 'INTERNAL_ERROR'), respond.json(exam())] });
      part(element, 'state')?.querySelector('button')?.focus();
      await click(element, part(element, 'state')?.querySelector('button'));
      expect([onScreen(element)[0], focused(element)?.tagName]).toEqual(['Pregunta 1 de 3', 'H2']); // the button went
      const loading = await taking({ [GET]: never });
      expect(part(loading.element, 'skeleton')).not.toBeNull();
      const off = await taking({ [POST]: respond.problem(404, 'EXAM_NOT_FOUND') });
      await answerAll(off.element);
      part(off.element, 'send-answers')?.focus();
      await send(off.element);
      expect(text(part(off.element, 'state'))).toContain('Este examen ya no está disponible.');
      expect(text(focused(off.element))).toBe('Examen: Cambiar la clave');
    });

    it('does not put an older answer over how the attempt went', async () => {
      const [sending, reading] = [held(), held()];
      const { element } = await taking({ [GET]: [respond.json(exam()), reading.answer], [POST]: sending.answer });
      await answerAll(element);
      await send(element);
      await click(element, part(element, 'back'));
      await click(element, part(element, 'take-exam')); // read again while the answers are on their way
      sending.waiting[0]?.(respond.json(afterFailing()));
      await settle(element);
      reading.waiting[0]?.(respond.json(exam()));
      await settle(element);
      expect(text(part(element, 'exam-score'))).toContain('2 de 3 correctas.');
      expect(text(focused(element))).toBe('Estás a una respuesta de aprobar');
    });

    it('does not take the focus from who went on with the page, nor shows itself to who left it', async () => {
      const { answer, waiting } = held();
      const { element } = await taking({ [POST]: answer });
      const outside = document.createElement('button');
      document.body.append(outside);
      await answerAll(element);
      await send(element);
      outside.focus();
      waiting[0]?.(respond.json(afterFailing()));
      await settle(element);
      expect(document.activeElement).toBe(outside);
      expect(part(element, 'exam-result')).not.toBeNull();
      const left = held();
      const other = await taking({ [POST]: left.answer });
      await answerAll(other.element);
      await send(other.element);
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
      expect(part(element, 'question')).toBeNull();
      await click(element, part(element, 'take-exam'));
      element.articleId = undefined;
      await settle(element);
      expect([part(element, 'question'), text(shadow(element).querySelector('h2'))]).toEqual([null, 'Acceso']); // the topic it was opened from
    });

    it('tells what was chosen to nobody but the API: not in an address, not in an event, not in an attribute', async () => {
      const { api, element } = await academy({ [POST]: respond.json(afterFailing()) });
      const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
      await openFromTopic(element);
      await click(element, part(element, 'take-exam'));
      await answerAll(element);
      await send(element);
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
      expect([part(element, 'question'), part(element, 'article') === null]).toEqual([null, false]); // the article stays, read again
      await click(element, part(element, 'take-exam'));
      expect(checked(element)).toEqual([]);
    });
  });

  describe('of a course', () => {
    const summary = (overrides: object = {}) => ({ id: COURSE, title: 'Primeros pasos', description: 'El primer día.', audience: null, minutes: 6, articleCount: 2, completedCount: 0, finishedAt: null, exam: offer, ...overrides });
    const course = (completions: ReadonlyArray<object | null>, overrides: object = {}) => ({
      id: COURSE,
      title: 'Primeros pasos',
      description: 'El primer día.',
      audience: null,
      minutes: 6,
      completedCount: completions.filter((completion) => completion !== null).length,
      finishedAt: null,
      exam: offer,
      certificateLook: null,
      sections: [],
      articles: [offered(KEY, 'Cambiar la clave', completions[0]), offered(INVITE, 'Invitar a alguien', completions[1])],
      ...overrides,
    });
    const COURSE_GET = `GET /v1/me/courses/${COURSE}`;
    const courseExam = (overrides: object = {}) => exam({ id: COURSE, kind: 'COURSE', title: 'Primeros pasos', ...overrides });
    const missed = [{ text: '¿Quién invita?', article: { id: INVITE, title: 'Invitar a alguien' } }, { text: '¿Y cuándo?', article: null }];
    const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
      const mounted = await academy({
        'GET /v1/me/academy': respond.json(home({ courses: [summary()] })),
        [`GET /v1/me/articles/${KEY}`]: respond.json(article({ exam: null })),
        [COURSE_GET]: respond.json(course([null, null])),
        [`GET /v1/me/exams/${COURSE}`]: respond.json(courseExam()),
        ...overrides,
      });
      await click(mounted.element, parts(mounted.element, 'menu-item')[1]); // «Cursos»
      await click(mounted.element, part(mounted.element, 'course-button'));
      return mounted;
    };

    it('is counted with its articles, and is the last of its steps', async () => {
      const { element } = await opened();
      expect([...(part(element, 'course-articles')?.querySelectorAll('ol > li') ?? [])].map(text)).toEqual([
        '1 Lo que sigue Cambiar la clave Los pasos para cambiarla. 2 min Iniciar',
        '2 Invitar a alguien 2 min',
        '3 Examen 3 preguntas, se aprueba con 3',
      ]);
      expect(text(part(element, 'course-continue'))).toBe('Iniciar');
      await click(element, part(element, 'course-exam')); // the order guides, it does not block
      expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Primeros pasos');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'course-exam'));
    });

    it('says how many articles are left, not what the course has, to who passed it before any of them', async () => {
      const passedFirst = { exam: passedOffer };
      const { element } = await opened({ 'GET /v1/me/academy': respond.json(home({ courses: [summary(passedFirst)] })), [COURSE_GET]: respond.json(course([null, null], passedFirst)) });
      expect(text(part(element, 'course-continue'))).toBe('Seguir');
      await click(element, part(element, 'back'));
      await click(element, parts(element, 'menu-item')[1]);
      expect(text(part(element, 'course-button'))).toContain('0 de 2 artículos');
    });

    it('is what is left once its articles are completed', async () => {
      const { api, element } = await opened({ 'GET /v1/me/academy': respond.json(home({ courses: [summary({ completedCount: 2 })] })), [COURSE_GET]: respond.json(course([read, read])) });
      expect(text(part(element, 'course-continue'))).toBe('Hacer el examen');
      await click(element, part(element, 'course-continue'));
      expect(reads(api.calls, `/v1/me/exams/${COURSE}`)).toBe(1);
      expect(text(focused(element))).toBe('Examen: Primeros pasos');
    });

    it('comes after the last article of the course', async () => {
      const { element } = await opened({ [COURSE_GET]: [respond.json(course([read, null])), respond.json(course([read, read]))], [`PUT /v1/me/articles/${INVITE}/completion`]: respond.json(read) });
      await click(element, row(element, INVITE));
      await click(element, part(element, 'complete'));
      expect(text(shadow(element).querySelector('h2'))).toBe('Examen: Primeros pasos');
      expect([text(part(element, 'back')), text(part(element, 'exam-steps')?.querySelector('p'))]).toEqual(['Primeros pasos', 'Examen: Primeros pasos']);
    });

    it('leads from what was missed to the article where it is reviewed', async () => {
      const { element } = await opened({ [`GET /v1/me/exams/${COURSE}`]: respond.json(courseExam({ attempt: 2, attemptsLeft: 2, last: { ...failed, missed } })) });
      await click(element, part(element, 'course-exam'));
      expect(plan(element)).toEqual([
        ['1 Repasa «Invitar a alguien» Fallaste: ¿Quién invita? Abrir', 'step', 'action'],
        ['2 Repasa esta pregunta Fallaste: ¿Y cuándo?', null, null],
        ['3 Haz el examen otra vez Puedes hacerlo ahora mismo, aunque no repases. Intentar de nuevo', null, 'secondary'],
      ]);
      await click(element, part(element, 'review'));
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Invitar a alguien']);
      expect(element.articleId).toBe(INVITE);
      await click(element, part(element, 'back'));
      expect(text(shadow(element).querySelector('h2'))).toBe('Primeros pasos');
      expect(focused(element)).toBe(row(element, INVITE));
    });

    it('puts together what is reviewed in the same article, in the order it was asked', async () => {
      const of = (question: string, articleId: string | null, title = '') => ({ text: question, article: articleId === null ? null : { id: articleId, title } });
      const all = [of('¿Quién invita?', INVITE, 'Invitar a alguien'), of('¿Y cuándo?', null), of('¿Dónde está la clave?', KEY, 'Cambiar la clave'), of('¿A cuántos?', INVITE, 'Invitar a alguien'), of('¿Con qué correo?', null)];
      const { element } = await opened({ [`GET /v1/me/exams/${COURSE}`]: respond.json(courseExam({ attempt: 2, attemptsLeft: 2, last: { ...failed, missed: all } })) });
      await click(element, part(element, 'course-exam'));
      const planned = [...(part(element, 'exam-result')?.querySelectorAll('ol > li') ?? [])];
      expect(planned.map((step) => [text(step.querySelector('h3')), ...[...step.querySelectorAll('[part~="missed"]')].map(text)])).toEqual([
        ['Repasa «Invitar a alguien»', '¿Quién invita?', '¿A cuántos?'],
        ['Repasa «Cambiar la clave»', '¿Dónde está la clave?'],
        ['Repasa estas preguntas', '¿Y cuándo?', '¿Con qué correo?'],
        ['Haz el examen otra vez'],
      ]);
      expect(planned.map((step) => text(step.querySelector('p')))).toEqual(['Fallaste 2 preguntas:', 'Fallaste: ¿Dónde está la clave?', 'Fallaste 2 preguntas:', 'Puedes hacerlo ahora mismo, aunque no repases.']);
    });

    it('only offers it again when nothing of what was missed is still asked', async () => {
      const { element } = await opened({ [`GET /v1/me/exams/${COURSE}`]: respond.json(courseExam({ attempt: 2, attemptsLeft: 2, last: { ...failed, missed: [] } })) });
      await click(element, part(element, 'course-exam'));
      expect(plan(element)).toEqual([['1 Haz el examen otra vez Puedes hacerlo ahora mismo, aunque no repases. Intentar de nuevo', 'step', 'action']]);
    });

    it('finishes the course once passed, says so and leads back to it', async () => {
      const finished = course([read, read], { finishedAt: DAY, exam: passedOffer });
      const { element } = await opened({ [COURSE_GET]: [respond.json(course([read, read])), respond.json(finished)], [`POST /v1/me/exams/${COURSE}/attempts`]: respond.json(afterPassing({ id: COURSE, kind: 'COURSE', title: 'Primeros pasos' })) });
      await click(element, part(element, 'course-continue'));
      await answerAll(element);
      await send(element);
      expect(text(focused(element))).toBe('Aprobaste el examen');
      expect(text(part(element, 'course-done'))).toBe('Completaste el curso «Primeros pasos».');
      await click(element, part(element, 'to-course'));
      expect(text(part(element, 'course-progress'))).toBe('Completado el 3 ene 2027');
      expect(part(element, 'course-continue')).toBeNull();
      expect(text(part(element, 'course-exam'))).toBe('Examen 3 preguntas, se aprueba con 3 Aprobado');
    });

    it('leads on to what is left when it is passed before the articles', async () => {
      const { element } = await opened({ [`POST /v1/me/exams/${COURSE}/attempts`]: respond.json(afterPassing({ id: COURSE, kind: 'COURSE', title: 'Primeros pasos' })), [COURSE_GET]: [respond.json(course([read, null])), respond.json(course([read, null], { exam: passedOffer }))] });
      await click(element, part(element, 'course-exam'));
      await answerAll(element);
      await send(element);
      expect(text(part(element, 'next'))).toBe('Siguiente: Invitar a alguien');
      await click(element, part(element, 'next'));
      expect(text(focused(element))).toBe('Invitar a alguien');
      expect(part(element, 'next')).toBeNull(); // it is the last thing left
    });

    it('reads nothing else again to look at one that was passed', async () => {
      const { api, element } = await opened({ [COURSE_GET]: respond.json(course([read, read], { finishedAt: DAY, exam: passedOffer })), [`GET /v1/me/exams/${COURSE}`]: respond.json(afterPassing({ id: COURSE, kind: 'COURSE', title: 'Primeros pasos' })) });
      await click(element, part(element, 'course-exam'));
      expect(text(part(element, 'exam-result')?.querySelector('h2'))).toBe('Aprobaste el examen');
      expect([reads(api.calls, '/v1/me/academy'), reads(api.calls, `/v1/me/courses/${COURSE}`)]).toEqual([1, 1]);
    });

    it('says it was passed, as in another tab, to who had not seen it', async () => {
      const { api, element } = await reading({ [GET]: respond.json(afterPassing()) });
      await click(element, part(element, 'take-exam'));
      expect(reads(api.calls, '/v1/me/academy')).toBe(2);
      await click(element, part(element, 'back'));
      expect(text(part(element, 'completed'))).toBe('Aprobado el 3 ene 2027.');
    });

    it('is not asked of who finished the course before it had one, though they may take it', async () => {
      const { element } = await opened({ [COURSE_GET]: respond.json(course([read, read], { finishedAt: DAY })) });
      expect(text(part(element, 'course-progress'))).toBe('Completado el 3 ene 2027');
      expect(part(element, 'course-continue')).toBeNull();
      expect(part(element, 'course-exam')).not.toBeNull();
    });
  });

  /** ADR-0176 §3: with the cover beside it, its questions are there and nowhere else. */
  describe('in a portal', () => {
    const inPortal = (overrides: Parameters<typeof stubApi>[0] = {}) => taking(overrides, { layout: 'cover' });
    const listed = (element: Element) => [...(part(element, 'cover')?.querySelectorAll('li') ?? [])].map((row) => (row.getAttribute('aria-current') === 'step' ? `[${text(row)}]` : text(row)));
    const question = (element: Element, words: string) => parts(element, 'cover-step').find((candidate) => text(candidate).includes(words)) ?? null;

    it('has its questions in the cover, each with whether it was answered, and leads to any of them', async () => {
      const { element } = await inPortal();
      expect(part(element, 'cover')?.getAttribute('aria-label')).toBe('Examen: Cambiar la clave');
      expect(text(part(element, 'cover-progress'))).toBe('Se aprueba con 3 de 3. Te quedan 3 intentos hoy.');
      expect(listed(element)).toEqual(['[1 Pregunta 1 Sin responder]', '2 Pregunta 2 Sin responder', '3 Pregunta 3 Sin responder', 'Revisar y enviar']);
      await choose(element, 'En tu perfil');
      expect(listed(element)[0]).toBe('[1 Pregunta 1 Respondida]');
      await click(element, question(element, 'Pregunta 3'));
      expect(onScreen(element)).toEqual(['Pregunta 3 de 3', 'Se puede compartir.']);
      expect([focused(element), listed(element)]).toEqual([heading(element), ['Pregunta 1 Respondida', '2 Pregunta 2 Sin responder', '[3 Pregunta 3 Sin responder]', 'Revisar y enviar']]);
      await click(element, question(element, 'Revisar y enviar'));
      expect([text(heading(element)), listed(element).at(-1)]).toEqual(['Revisa tus respuestas', '[Revisar y enviar]']);
    });

    it('goes back to its article from the cover, and what was chosen stays', async () => {
      const { element } = await inPortal();
      await choose(element, 'En tu perfil');
      await click(element, part(element, 'cover-back'));
      expect([text(shadow(element).querySelector('h2')), part(element, 'cover-back')]).toEqual(['Cambiar la clave', null]);
      await click(element, part(element, 'take-exam'));
      expect(listed(element)[0]).toBe('Pregunta 1 Respondida');
    });

    it('leaves the cover to the course again once it is sent', async () => {
      const { element } = await inPortal({ [POST]: respond.json(afterPassing()) });
      await answerAll(element);
      await send(element);
      expect([part(element, 'exam-result') !== null, part(element, 'cover-back')]).toEqual([true, null]);
    });
  });
});
