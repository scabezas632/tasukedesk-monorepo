// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exam, ExamQuestion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ExamActions } from '../../../utils/exams';
import ExamEditor from '../ExamEditor.vue';

/** ADR-0170 §6, §9: writing the exam of an article or of a course, for whoever publishes in its product. */
const copy = es.dojo.exam;
const option = (id: string, text: string, right = false) => ({ id, text, right });
const question = (id: string, overrides: Partial<ExamQuestion> = {}): ExamQuestion => ({ id, kind: 'ONE', text: `¿${id}?`, options: [option(`${id}-a`, 'Sí', true), option(`${id}-b`, 'No')], answer: null, reviewArticleId: null, translations: [], asked: 0, missed: 0, ...overrides });
const exam = (overrides: Partial<Exam> = {}): Exam => ({
  id: 'x1', kind: 'ARTICLE', productId: 'p1', title: 'Entrar', language: 'es', version: 3, number: 1, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false,
  questions: [question('q1'), question('q2'), question('q3')], articles: [], answered: 0, passed: 0, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: { agentId: 'a1', displayName: 'Ana' }, ...overrides,
});
const blank = (overrides: Partial<Exam> = {}): Exam => exam({ version: 0, enabled: false, questions: [], updatedAt: null, updatedBy: null, ...overrides });
const forCourse = (overrides: Partial<Exam> = {}): Exam =>
  exam({ kind: 'COURSE', articles: [{ id: 'x1', title: 'Entrar', published: true }, { id: 'x2', title: 'Cobros', published: false }], questions: [question('q1', { reviewArticleId: 'x1' })], ...overrides });

let calls: { [K in keyof ExamActions]: ReturnType<typeof vi.fn<ExamActions[K]>> };
let mounted: Array<{ unmount: () => void }> = [];
beforeEach(() => {
  calls = { read: vi.fn(() => Promise.resolve(exam({ version: 4 }))), save: vi.fn(() => Promise.resolve({ ok: true as const, version: 4 })) };
  vi.stubGlobal('useApi', () => () => Promise.resolve({ total: 0, items: [], nextCursor: null }));
});
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.unstubAllGlobals();
});

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
async function make(open: Exam = exam(), academyName: string | null = 'Academia') {
  const wrapper = mount(ExamEditor, { props: { exam: open, academyName, actions: calls }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const part = (name: string): string => `[data-part="${name}"]`;
const has = (wrapper: W, name: string): boolean => wrapper.find(part(name)).exists();
const field = (wrapper: W, name: string, at = 0) => wrapper.findAll<HTMLInputElement>(`${part(name)} input, ${part(name)} textarea, ${part(name)} select`)[at]!;
/** The rows of the index, one per question. */
const rows = (wrapper: W) => wrapper.findAll(part('exam-row'));
const texts = (wrapper: W): string[] => wrapper.findAll(part('exam-row-text')).map((line) => line.text());
/** Opens a question from the index by its place, or the rules. */
const choose = async (wrapper: W, item: number | 'rules'): Promise<void> => {
  await (item === 'rules' ? wrapper.get(part('exam-rules-row')) : rows(wrapper)[item - 1]!).trigger('click');
  await flushPromises();
};
const heading = (wrapper: W): string => wrapper.get(part('exam-heading')).text();
const press = async (wrapper: W, name: string, at = 0): Promise<void> => {
  await wrapper.findAll(part(name))[at]!.trigger('click');
  await flushPromises();
};
/** Presses a button by its accessible name. */
const on = async (wrapper: W, name: string): Promise<void> => {
  await wrapper.get(`button[aria-label="${name}"]`).trigger('click');
  await flushPromises();
};
const current = (wrapper: W): string[] => wrapper.findAll('[aria-current="true"]').map((row) => row.attributes('data-part')!);
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};
const focused = (): string | null | undefined => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.closest('[data-part]')?.getAttribute('data-part');
const view = (wrapper: W): string | undefined => wrapper.get(part('exam-columns')).attributes('data-view');
const sent = () => calls.save.mock.lastCall?.[1];

describe('the head of the page', () => {
  it('says where you are, with links back to what the exam is of, and whether it is on', async () => {
    const article = await make();
    const crumbs = article.get('nav[aria-label="Dónde estás"]');
    expect(crumbs.findAll('a').map((link) => [link.text(), link.attributes('href')])).toEqual([['Artículos', '/dojo'], ['Entrar', '/dojo/articles/x1']]);
    expect(crumbs.get('[aria-current="page"]').text()).toBe(copy.title);
    expect(article.get(part('exam-status')).text()).toBe(es.common.stateTag.on);
    const course = await make(forCourse({ enabled: false }));
    expect(course.findAll('nav[aria-label="Dónde estás"] a').map((link) => link.attributes('href'))).toEqual(['/dojo/courses', '/dojo/courses/x1']);
    expect(course.get(part('exam-status')).text()).toBe(es.common.stateTag.off);
  });

  it.each([
    [0, 0, 'Nadie lo hizo todavía'],
    [1, 1, '1 persona lo hizo y aprobó'],
    [1, 0, '1 persona lo hizo y no aprobó'],
    [3, 3, '3 personas lo hicieron y las 3 aprobaron'],
    [3, 2, '3 personas lo hicieron y 2 aprobaron'],
    [3, 1, '3 personas lo hicieron y 1 aprobó'],
    [3, 0, '3 personas lo hicieron y nadie aprobó'],
  ])('says in one line how %i people did, %i passing', async (answered, passed, line) => {
    expect((await make(exam({ answered, passed }))).get(part('exam-fact')).text()).toBe(line);
  });
});

describe('the index of the exam', () => {
  it('has the rules with their summary and one row per question, with how many missed it once somebody was asked', async () => {
    const wrapper = await make(exam({ questions: [question('q1', { asked: 3, missed: 0 }), question('q2', { asked: 3, missed: 1 }), question('q3', { text: '' })] }));
    expect(wrapper.get(part('exam-rules-row')).text()).toContain('3 de 3, 3 intentos por día');
    expect(texts(wrapper)).toEqual(['¿q1?', '¿q2?', 'Pregunta 3']);
    expect(rows(wrapper).map((row) => row.find(part('exam-row-missed')).exists() ? row.get(part('exam-row-missed')).text() : '')).toEqual(['0 de 3 la fallaron', '1 de 3 la fallaron', '']);
    expect(wrapper.find('nav[aria-label="Índice del examen"]').exists()).toBe(true);
    expect(wrapper.findAll('h1')).toHaveLength(2); // the one of the centre, and the one of a narrow screen with the index alone
  });

  it('marks a question that at least half missed, and at least two, and opens on the first of them', async () => {
    const wrapper = await make(exam({ questions: [question('q1', { asked: 1, missed: 1 }), question('q2', { asked: 5, missed: 2 }), question('q3', { asked: 4, missed: 2 })] }));
    expect(rows(wrapper).map((row) => row.find('[data-part="exam-row-often"]').exists())).toEqual([false, false, true]);
    expect(heading(wrapper)).toBe('Pregunta 3 de 3');
    expect(current(wrapper)).toEqual(['exam-row']);
    expect(rows(wrapper)[2]!.attributes('aria-current')).toBe('true');
    expect(wrapper.get(part('exam-question-missed')).text()).toContain('2 de 4 personas la fallaron');
    expect(wrapper.get(part('exam-question-missed')).text()).toContain(copy.often.hint);
    await choose(wrapper, 2);
    expect(has(wrapper, 'exam-question-missed')).toBe(false);
  });

  it('opens on the first question when none is marked, and on the rules with an invitation when there is none', async () => {
    expect(heading(await make())).toBe('Pregunta 1 de 3');
    const empty = await make(blank());
    expect(heading(empty)).toBe(copy.rules);
    expect(empty.get(part('exam-rules')).text()).toContain(copy.noQuestions);
    expect(current(empty)).toEqual(['exam-rules-row']);
  });

  it('opens what is chosen with the focus on its heading, and on a narrow screen goes back to its row', async () => {
    const wrapper = await make();
    expect(view(wrapper)).toBe('index');
    await choose(wrapper, 2);
    expect(view(wrapper)).toBe('item');
    expect(focused()).toBe('exam-heading');
    expect(heading(wrapper)).toBe('Pregunta 2 de 3');
    await press(wrapper, 'exam-all');
    expect(view(wrapper)).toBe('index');
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element);
    await choose(wrapper, 'rules');
    expect(heading(wrapper)).toBe(copy.rules);
    expect(focused()).toBe('exam-heading');
  });
});

describe('the question in the centre', () => {
  it('says where the article to review is, with a link to its editor', async () => {
    expect((await make()).get(part('exam-open-article')).attributes('href')).toBe('/dojo/articles/x1');
    const course = await make(forCourse({ questions: [question('q1', { reviewArticleId: 'x2' })] }));
    expect(course.get(part('exam-open-article')).attributes('href')).toBe('/dojo/articles/x2');
    expect(has(await make(forCourse({ questions: [question('q1')] })), 'exam-open-article')).toBe(false);
  });

  it('is drawn beside as the customer gets it, without the right answer and with nothing to press, and follows what is written', async () => {
    const wrapper = await make();
    const preview = () => wrapper.get(part('exam-preview'));
    expect(preview().text()).toContain('Pregunta 1 de 3');
    await field(wrapper, 'exam-question-text').setValue('¿Quién invita?');
    await field(wrapper, 'exam-option-text', 0).setValue('El dueño');
    expect(preview().text()).toContain('¿Quién invita?');
    expect(preview().findAll(part('exam-preview-option')).map((line) => line.text())).toEqual(['El dueño', 'No']);
    expect(preview().text()).toContain(copy.preview.note);
    expect(preview().find('input, button, a, select, textarea, [tabindex]').exists()).toBe(false);
    await field(wrapper, 'exam-question-kind').setValue('TRUE_FALSE');
    expect(preview().findAll(part('exam-preview-option')).map((line) => line.text())).toEqual(['Verdadero', 'Falso']);
  });
});

describe('the rules', () => {
  it('holds what it takes to pass, and beside it how people did, who passed it and who changed it last', async () => {
    const wrapper = await make(exam({ answered: 12, passed: 9 }));
    await choose(wrapper, 'rules');
    expect([field(wrapper, 'exam-pass-mark').element.value, field(wrapper, 'exam-attempts').element.value, field(wrapper, 'exam-enabled').element.checked, field(wrapper, 'exam-shuffled').element.checked]).toEqual(['80', '3', true, true]);
    expect(wrapper.get(part('exam-pass-mark')).text()).toContain('Correctas para aprobar: 3 de 3.');
    expect(wrapper.get(part('exam-rules')).text()).toContain(copy.notes.on.article);
    expect(wrapper.get(part('exam-results')).text()).toContain('12 personas lo hicieron en los últimos 12 meses.');
    expect(wrapper.get(part('exam-results')).text()).toContain('Lo aprobaron 9.');
    expect(wrapper.get(part('exam-results')).text()).toContain(copy.results.answers);
    expect(wrapper.get(part('exam-edited')).text()).toContain('Ana');
    expect(has(wrapper, 'completers')).toBe(true);
    expect(has(wrapper, 'exam-preview')).toBe(false);
  });

  it('is off and empty while nobody wrote it, and tells nothing of anybody', async () => {
    const wrapper = await make(blank());
    expect(wrapper.get(part('exam-rules')).text()).toContain(copy.notes.off.article);
    expect(wrapper.get(part('exam-rules')).text()).toContain(copy.enabledHint);
    expect([has(wrapper, 'exam-results'), has(wrapper, 'completers'), has(wrapper, 'exam-edited')]).toEqual([false, false, false]);
    const course = await make(blank({ kind: 'COURSE' }));
    expect(course.get(part('exam-rules')).text()).toContain(copy.notes.off.course);
    expect(course.get(part('exam-rules')).text()).toContain(copy.enabled.course);
  });
});

describe('the certificate of whoever passes it (ADR-0170 §7)', () => {
  it('is offered with what it proves, and saved with the rest', async () => {
    const wrapper = await make();
    await choose(wrapper, 'rules');
    expect(field(wrapper, 'certificate').element.checked).toBe(false);
    expect(wrapper.get(part('certificate')).text()).toBe(es.dojo.certificate.label.article);
    expect(wrapper.get(part('certificate-option')).text()).toContain(es.dojo.certificate.hint.article);
    await field(wrapper, 'certificate').setValue(true);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(sent()).toMatchObject({ certificate: true });
  });

  it('is not of the exam of a course: finishing the course is what gives it', async () => {
    const wrapper = await make(forCourse());
    await choose(wrapper, 'rules');
    expect(has(wrapper, 'certificate-option')).toBe(false);
    await submit(wrapper);
    expect(sent()).toMatchObject({ certificate: false });
  });

  it('says that nobody gets one while the academy has no name', async () => {
    const wrapper = await make(exam({ certificate: true }), null);
    await choose(wrapper, 'rules');
    expect(wrapper.get(part('certificate-no-name')).text()).toBe(es.dojo.certificate.noName);
    await field(wrapper, 'certificate').setValue(false);
    expect(has(wrapper, 'certificate-no-name')).toBe(false);
  });
});

describe('writing an exam', () => {
  it('goes from nothing to one the customers are asked for, with the focus on what comes next', async () => {
    const wrapper = await make(blank());
    await press(wrapper, 'exam-question-add');
    expect(focused()).toBe('exam-question-text');
    expect(heading(wrapper)).toBe('Pregunta 1 de 1');
    expect(view(wrapper)).toBe('item');
    await field(wrapper, 'exam-question-text').setValue('¿Quién\ninvita?');
    await field(wrapper, 'exam-option-text', 0).setValue('Cualquiera');
    await field(wrapper, 'exam-option-text', 1).setValue('El administrador');
    await wrapper.findAll(part('exam-option-right'))[1]!.setValue(true);
    await choose(wrapper, 'rules');
    await field(wrapper, 'exam-pass-mark').setValue('75');
    await field(wrapper, 'exam-attempts').setValue('2');
    await field(wrapper, 'exam-shuffled').setValue(false);
    await field(wrapper, 'exam-enabled').setValue(true);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledOnce();
    expect(calls.save.mock.lastCall?.[0]).toBe(0);
    expect(sent()).toMatchObject({ enabled: true, passMark: 75, attemptsPerDay: 2, shuffled: false, questions: [{ kind: 'ONE', text: '¿Quién invita?', answer: null, reviewArticleId: null, options: [{ text: 'Cualquiera', right: false }, { text: 'El administrador', right: true }] }] });
    expect(wrapper.get(part('exam-save-state')).text()).toBe(es.dojo.article.saved);
    expect(wrapper.get(part('exam-bar')).text()).toContain(copy.keeps);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
    expect(wrapper.emitted('changed')).toEqual([[exam({ version: 4 })]]);
  });

  it('is saved half written while the customers are not asked for it, and once they are opens the first that is missing something and marks every one', async () => {
    const wrapper = await make(blank());
    await press(wrapper, 'exam-question-add');
    await press(wrapper, 'exam-question-add');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledOnce();
    await choose(wrapper, 'rules');
    await field(wrapper, 'exam-enabled').setValue(true);
    await press(wrapper, 'exam-all');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledOnce();
    expect(rows(wrapper).map((row) => row.text().includes(copy.faulty))).toEqual([true, true]);
    expect(heading(wrapper)).toBe('Pregunta 1 de 2');
    expect(view(wrapper)).toBe('item');
    expect(wrapper.get(part('exam-question')).text()).toContain(copy.reasons.text.REQUIRED);
    expect(wrapper.get(part('exam-question-options')).text()).toContain(copy.reasons.options.OPTIONS);
    expect(wrapper.get(part('exam-error')).text()).toBe(es.dojo.article.fixErrors);
    expect(focused()).toBe('exam-question-text');
  });

  it('asks for a question beside the button that adds one when there is none', async () => {
    const wrapper = await make(exam({ questions: [question('q1')] }));
    await on(wrapper, 'Quitar la pregunta 1');
    await submit(wrapper);
    expect(calls.save).not.toHaveBeenCalled();
    expect(wrapper.get(part('exam-questions-error')).text()).toContain(copy.reasons.questions.REQUIRED);
    expect(focused()).toBe('exam-question-add');
    expect(view(wrapper)).toBe('index');
  });

  it('says beside each number that it is not one that can be, on the rules', async () => {
    const wrapper = await make();
    await choose(wrapper, 'rules');
    await field(wrapper, 'exam-pass-mark').setValue('120');
    await field(wrapper, 'exam-attempts').setValue('11');
    await choose(wrapper, 2);
    await submit(wrapper);
    expect(calls.save).not.toHaveBeenCalled();
    expect(heading(wrapper)).toBe(copy.rules);
    expect(wrapper.get(part('exam-rules-row')).text()).toContain(copy.faulty);
    expect(wrapper.get(part('exam-pass-mark')).text()).toContain(copy.reasons.passMark);
    expect(wrapper.get(part('exam-pass-mark')).text()).not.toContain('Correctas para aprobar');
    expect(wrapper.get(part('exam-attempts')).text()).toContain('Escribe un número entero de 1 a 10.');
    expect(focused()).toBe('exam-pass-mark');
  });

  it('asks true or false without options, and gives them back if the kind changes again', async () => {
    const wrapper = await make(exam({ questions: [question('q1')] }));
    await field(wrapper, 'exam-question-kind').setValue('TRUE_FALSE');
    expect(wrapper.findAll(part('exam-option'))).toHaveLength(0);
    await submit(wrapper);
    expect(wrapper.get(part('exam-question')).text()).toContain(copy.reasons.options.ANSWER);
    expect(focused()).toBe('exam-question-options');
    await wrapper.get(part('exam-answer-false')).setValue(true);
    await submit(wrapper);
    expect(sent()?.questions[0]).toMatchObject({ kind: 'TRUE_FALSE', options: [], answer: false });
    await field(wrapper, 'exam-question-kind').setValue('SEVERAL');
    expect(wrapper.findAll<HTMLInputElement>(part('exam-option-right')).map(({ element }) => [element.type, element.checked])).toEqual([['checkbox', true], ['checkbox', false]]);
    await wrapper.findAll(part('exam-option-right'))[1]!.setValue(true);
    await submit(wrapper);
    expect(sent()?.questions[0]!.options.map(({ right }) => right)).toEqual([true, true]);
  });

  it('adds options up to six, also with Enter, and takes them away down to two, without losing the focus', async () => {
    const wrapper = await make(exam({ questions: [question('q1')] }));
    const options = () => wrapper.findAll<HTMLInputElement>(`${part('exam-option-text')} input`);
    expect(has(wrapper, 'exam-option-remove')).toBe(false); // it needs two
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    options()[0]!.element.dispatchEvent(enter);
    await flushPromises();
    expect(enter.defaultPrevented).toBe(true); // it never saves the form
    expect(document.activeElement).toBe(options()[1]!.element);
    await options()[1]!.trigger('keydown', { key: 'Enter' });
    expect(options()).toHaveLength(3);
    expect(document.activeElement).toBe(options()[2]!.element);
    for (let more = 0; more < 3; more += 1) await press(wrapper, 'exam-option-add');
    expect([options().length, has(wrapper, 'exam-option-add')]).toEqual([6, false]);
    expect(document.activeElement).toBe(options()[5]!.element);
    await on(wrapper, 'Quitar la opción 6');
    expect(focused()).toBe('Quitar la opción 5');
    for (const at of [5, 4, 3]) await on(wrapper, `Quitar la opción ${at}`);
    expect(options().map(({ element }) => element.value)).toEqual(['Sí', 'No']);
    expect(focused()).toBe('Agregar una opción a la pregunta 1');
  });

  it('moves a question one place, says where it went and keeps the focus on it', async () => {
    const wrapper = await make();
    await choose(wrapper, 3);
    await on(wrapper, 'Subir la pregunta 3');
    expect(texts(wrapper)).toEqual(['¿q1?', '¿q3?', '¿q2?']);
    expect(wrapper.get(part('exam-moved')).text()).toBe('La pregunta quedó en el lugar 2 de 3.');
    expect(heading(wrapper)).toBe('Pregunta 2 de 3');
    expect(focused()).toBe('Subir la pregunta 2');
    await on(wrapper, 'Subir la pregunta 2');
    expect(focused()).toBe('Bajar la pregunta 1'); // it has no way up
  });

  it('removes a question and opens the next one, the one before at the end, or the rules when none is left', async () => {
    const wrapper = await make();
    await choose(wrapper, 2);
    await on(wrapper, 'Quitar la pregunta 2');
    expect(texts(wrapper)).toEqual(['¿q1?', '¿q3?']);
    expect(wrapper.get(part('exam-moved')).text()).toBe('Se quitó la pregunta 2.');
    expect(heading(wrapper)).toBe('Pregunta 2 de 2');
    expect(focused()).toBe('Quitar la pregunta 2');
    await on(wrapper, 'Quitar la pregunta 2');
    expect(heading(wrapper)).toBe('Pregunta 1 de 1');
    await submit(wrapper);
    expect(sent()?.questions.map(({ id }) => id)).toEqual(['q1']);
    await on(wrapper, 'Quitar la pregunta 1');
    expect(heading(wrapper)).toBe(copy.rules);
    expect(focused()).toBe('exam-question-add');
  });

  it('offers no question past the forty an exam may have', async () => {
    const wrapper = await make(exam({ questions: Array.from({ length: 39 }, (_, at) => question(`q${at}`)) }));
    await press(wrapper, 'exam-question-add');
    expect(has(wrapper, 'exam-question-add')).toBe(false);
    expect(wrapper.get(part('exam-full')).text()).toBe('Un examen tiene como máximo 40 preguntas.');
  });

  it('keeps what was typed while it was being saved, still to be saved', async () => {
    const answer = Promise.withResolvers<{ ok: true; version: number }>();
    calls.save.mockReturnValueOnce(answer.promise);
    const wrapper = await make();
    await field(wrapper, 'exam-question-text').setValue('¿Uno?');
    await submit(wrapper);
    await field(wrapper, 'exam-question-text').setValue('¿Otro?');
    answer.resolve({ ok: true, version: 4 });
    await flushPromises();
    expect(texts(wrapper)[0]).toBe('¿Otro?');
    expect(wrapper.get(part('exam-save-state')).text()).toBe(es.dojo.article.unsaved);
    await submit(wrapper);
    expect(calls.save.mock.lastCall?.[0]).toBe(4);
  });
});

describe('the exam of a course', () => {
  it('says of each question where it is reviewed, among the articles of the course, and which of them the customers do not see', async () => {
    const wrapper = await make(forCourse());
    const review = wrapper.get<HTMLSelectElement>(`${part('exam-question-review')} select`);
    expect(review.element.value).toBe('x1');
    expect(review.findAll('option').map((choice) => choice.text())).toEqual([copy.chooseReview, 'Entrar', 'Cobros (los clientes no lo ven)']);
    await review.setValue('');
    await submit(wrapper);
    expect(wrapper.get(part('exam-question-review')).text()).toContain(copy.reasons.review.REVIEW);
    await review.setValue('x2');
    await submit(wrapper);
    expect(sent()?.questions[0]!.reviewArticleId).toBe('x2');
    expect(has(await make(), 'exam-question-review')).toBe(false); // the exam of an article is reviewed in it
  });

  it('says at once that the article of a question left the course, and is not saved so while the customers are asked for it', async () => {
    const wrapper = await make(forCourse({ questions: [question('q1', { reviewArticleId: 'x9' })] }));
    expect(wrapper.get(part('exam-question-review')).text()).toContain(copy.reasons.review.GONE);
    expect(rows(wrapper)[0]!.text()).toContain(copy.faulty);
    expect(field(wrapper, 'exam-question-review').element.value).toBe('');
    await field(wrapper, 'exam-question-text').setValue('¿Otra?');
    await submit(wrapper);
    expect(calls.save).not.toHaveBeenCalled();
    await field(wrapper, 'exam-question-review').setValue('x1');
    expect(wrapper.get(part('exam-question-review')).text()).not.toContain(copy.reasons.review.GONE);
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledOnce();
  });

  it('is turned off with a question whose article left the course, which it still says', async () => {
    const wrapper = await make(forCourse({ questions: [question('q1', { reviewArticleId: 'x9' })] }));
    await choose(wrapper, 'rules');
    await field(wrapper, 'exam-enabled').setValue(false);
    await choose(wrapper, 1);
    expect(wrapper.get(part('exam-question-review')).text()).toContain(copy.reasons.review.GONE);
    await submit(wrapper);
    expect(sent()).toMatchObject({ enabled: false, questions: [{ reviewArticleId: 'x9' }] });
  });
});

describe('what the API refuses', () => {
  it('is said beside the question it names, wherever that one goes', async () => {
    calls.save.mockResolvedValue({ ok: false, code: 'INVALID_EXAM', field: 'questions', reason: 'ANSWER', question: 2 });
    const wrapper = await make();
    await choose(wrapper, 'rules');
    await field(wrapper, 'exam-shuffled').setValue(false);
    await submit(wrapper);
    expect(rows(wrapper).map((row) => row.text().includes(copy.faulty))).toEqual([false, true, false]);
    expect(heading(wrapper)).toBe('Pregunta 2 de 3');
    expect(wrapper.get(part('exam-question')).text()).toContain(copy.reasons.options.ANSWER);
    expect(wrapper.get(part('exam-error')).text()).toBe(es.dojo.article.fixErrors);
    expect(focused()).toBe('exam-question-options');
    await on(wrapper, 'Subir la pregunta 2');
    expect(rows(wrapper).map((row) => row.text().includes(copy.faulty))).toEqual([true, false, false]);
  });

  it('is said at the foot when it names nothing of the form', async () => {
    calls.save.mockResolvedValue({ ok: false, code: 'ARTICLE_NOT_ALLOWED' });
    const wrapper = await make();
    await submit(wrapper);
    expect(wrapper.get(part('exam-error')).text()).toBe(es.errors.ARTICLE_NOT_ALLOWED);
  });
});

describe('two people in one exam', () => {
  const stale = { ok: false as const, code: 'CONCURRENT_MODIFICATION' };
  const theirs = () => exam({ version: 9, questions: [question('q7', { text: '¿La de Luis?' }), question('q8', { kind: 'TRUE_FALSE', options: [], answer: false })], updatedBy: { agentId: 'a2', displayName: 'Luis' } });
  const changed = async (): Promise<W> => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make();
    await field(wrapper, 'exam-question-text').setValue('¿La mía?');
    await submit(wrapper);
    return wrapper;
  };

  it('keeps what the second one changed beside what is saved, and saves it over only when they say so', async () => {
    const wrapper = await changed();
    const notice = wrapper.get(part('exam-conflict'));
    expect(document.activeElement).toBe(notice.element); // what saves it is at the foot, far from it
    expect(notice.text()).toContain(copy.conflict.title);
    expect(notice.text()).toContain('Luis');
    expect(notice.get('details').text()).toContain('¿La de Luis?');
    expect(notice.get('details').text()).toContain('Respuesta: Sí');
    expect(notice.get('details').text()).toContain('Respuesta: Falso');
    expect(texts(wrapper)[0]).toBe('¿La mía?');
    await press(wrapper, 'exam-keep-mine');
    expect(calls.save.mock.lastCall?.[0]).toBe(9);
    expect(sent()?.questions[0]!.text).toBe('¿La mía?');
    expect(has(wrapper, 'exam-conflict')).toBe(false);
  });

  it('puts what is saved in its place when they choose it', async () => {
    const wrapper = await changed();
    await press(wrapper, 'exam-use-saved');
    expect(texts(wrapper)).toEqual(['¿La de Luis?', '¿q8?']);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
  });

  it('shows the latest to who had changed nothing, and asks them to look again', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make();
    await submit(wrapper);
    expect(document.activeElement).toBe(wrapper.get(part('exam-moved-on')).element);
    expect(texts(wrapper)).toEqual(['¿La de Luis?', '¿q8?']);
  });

  it('says why the latest could not be read, and loses nothing', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockRejectedValue(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } }));
    const wrapper = await make();
    await field(wrapper, 'exam-question-text').setValue('¿La mía?');
    await submit(wrapper);
    expect(wrapper.get(part('exam-error')).text()).toBe(es.errors.API_UNREACHABLE);
    expect(texts(wrapper)[0]).toBe('¿La mía?');
  });
});

/** ADR-0172 §6: the rules are said once; the words of its questions, once in each language. */
describe('the exam in another language', () => {
  const words = copy.translation;
  const said = (id: string, text: string, outdated = false): ExamQuestion['translations'][number] => ({ language: 'en', text, options: [{ id: `${id}-a`, text: 'Yes' }, { id: `${id}-b`, text: 'No' }], outdated });
  const tab = (wrapper: W, name: string) => wrapper.findAll('[role="tab"]').find((one) => one.text().includes(name))!;
  const inEnglish = async (wrapper: W): Promise<void> => {
    await tab(wrapper, 'English').trigger('click');
    await flushPromises();
  };
  const states = (wrapper: W): string[] => rows(wrapper).map((row) => (row.find(part('exam-row-translation')).exists() ? row.get(part('exam-row-translation')).text() : ''));
  const note = (wrapper: W): string => wrapper.get(part('exam-translation-note')).text();

  it('is offered beside the original, with how far it is, and nothing else changes until it is chosen', async () => {
    expect(tab(await make(), 'English').text()).toContain(es.dojo.languages.missing);
    expect(tab(await make(exam({ questions: [question('q1', { translations: [said('q1', 'q1?')] }), question('q2')] })), 'English').text()).toContain(es.dojo.languages.partial);
    expect(tab(await make(exam({ questions: [question('q1', { translations: [said('q1', 'q1?', true)] }), question('q2')] })), 'English').text()).toContain(es.dojo.languages.outdated);
    const whole = await make(exam({ questions: [question('q1', { translations: [said('q1', 'q1?')] })] }));
    expect(tab(whole, 'English').text()).toBe('English');
    expect([has(whole, 'exam-question'), has(whole, 'exam-question-translation'), has(whole, 'exam-translation-note')]).toEqual([true, false, false]);
    expect(tab(await make(blank()), 'English').text()).toBe('English');
  });

  it('is written piece by piece beside what the question says, and saved with the rest of the exam', async () => {
    const wrapper = await make(exam({ questions: [question('q1'), question('q2', { kind: 'TRUE_FALSE', options: [], answer: true, text: 'Se cierra solo.' })] }));
    await inEnglish(wrapper);
    expect(note(wrapper)).toContain('Faltan 2 preguntas');
    expect([states(wrapper), has(wrapper, 'exam-question-add'), has(wrapper, 'exam-question-remove')]).toEqual([[es.dojo.languages.missing, es.dojo.languages.missing], false, false]);
    expect(wrapper.get(part('exam-translation-text')).text()).toContain('En español: ¿q1?');
    expect(wrapper.findAll(part('exam-translation-option')).map((one) => one.text().includes(words.right))).toEqual([true, false]);
    await field(wrapper, 'exam-translation-text').setValue('q1?');
    await field(wrapper, 'exam-translation-option', 0).setValue('Yes');
    expect(states(wrapper)[0]).toBe(es.dojo.languages.partial);
    await field(wrapper, 'exam-translation-option', 1).setValue('No');
    expect(states(wrapper)).toEqual(['', es.dojo.languages.missing]);
    expect(texts(wrapper)).toEqual(['q1?', 'Se cierra solo.']);
    expect(wrapper.findAll(part('exam-preview-option')).map((one) => one.text())).toEqual(['Yes', 'No']);
    await choose(wrapper, 2);
    expect([wrapper.findAll(part('exam-translation-option')).length, wrapper.get(part('exam-question-translation')).text()]).toEqual([0, expect.stringContaining(words.fixed)]);
    expect(wrapper.findAll(part('exam-preview-option')).map((one) => one.text())).toEqual(['True', 'False']);
    await field(wrapper, 'exam-translation-text').setValue('It closes by itself.');
    expect(note(wrapper)).toBe('Está traducido entero. Quien lee el artículo en inglés lo hace en inglés.');
    await submit(wrapper);
    expect(sent()?.questions.map(({ text, translations }) => [text, translations])).toEqual([
      ['¿q1?', [{ language: 'en', text: 'q1?', options: [{ id: 'q1-a', text: 'Yes' }, { id: 'q1-b', text: 'No' }] }]],
      ['Se cierra solo.', [{ language: 'en', text: 'It closes by itself.', options: [] }]],
    ]);
  });

  it('is left to be updated when the question changes, until it is corrected or still holds', async () => {
    const wrapper = await make(exam({ questions: [question('q1', { translations: [said('q1', 'q1?')] })] }));
    await field(wrapper, 'exam-question-text').setValue('¿Otra?');
    expect(tab(wrapper, 'English').text()).toContain(es.dojo.languages.outdated);
    await inEnglish(wrapper);
    expect([wrapper.get(part('exam-translation-outdated')).text(), states(wrapper)]).toEqual([expect.stringContaining(words.outdated.title), [es.dojo.languages.outdated]]);
    await press(wrapper, 'exam-translation-confirm');
    expect([has(wrapper, 'exam-translation-outdated'), states(wrapper), wrapper.get(part('exam-translation-confirmed')).text()]).toEqual([false, [''], words.confirmed]);
    calls.read.mockResolvedValue(exam({ version: 4, questions: [question('q1', { text: '¿Otra?', translations: [said('q1', 'q1?')] })] }));
    await submit(wrapper);
    expect(sent()?.questions[0]?.translations?.[0]?.confirmed).toBe(true);
    expect([has(wrapper, 'exam-translation-confirmed'), has(wrapper, 'exam-translation-outdated'), wrapper.emitted('dirty')!.at(-1)]).toEqual([false, false, [false]]);
    await field(wrapper, 'exam-translation-text').setValue('Another?');
    await submit(wrapper);
    expect(sent()?.questions[0]?.translations?.[0]).toEqual({ language: 'en', text: 'Another?', options: said('q1', '').options });
  });

  it('takes the agent to the language of what is wrong', async () => {
    const wrapper = await make(exam({ questions: [question('q1'), question('q2', { text: '' })] }));
    await inEnglish(wrapper);
    await submit(wrapper);
    expect([has(wrapper, 'exam-question'), heading(wrapper), focused()]).toEqual([true, 'Pregunta 2 de 2', 'exam-question-text']);
    await field(wrapper, 'exam-question-text').setValue('¿q2?');
    await inEnglish(wrapper);
    await choose(wrapper, 1);
    await field(wrapper, 'exam-translation-text').setValue('x'.repeat(301));
    await tab(wrapper, 'Español').trigger('click');
    await submit(wrapper);
    expect([has(wrapper, 'exam-question-translation'), focused(), calls.save.mock.calls.length]).toEqual([true, 'exam-translation-text', 0]);
  });

  it('has nothing to say while there is nothing to translate, and goes back to where a question is added', async () => {
    const wrapper = await make(blank({ enabled: true }));
    await inEnglish(wrapper);
    expect(note(wrapper)).toBe('Escribe primero las preguntas en español: aquí se traducen.');
    await submit(wrapper);
    expect([has(wrapper, 'exam-questions-error'), focused()]).toEqual([true, 'exam-question-add']);
  });
});
