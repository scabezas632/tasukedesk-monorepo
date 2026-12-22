import { describe, expect, it } from 'vitest';
import { parseHexColor } from '../../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyPageView } from '../../../application/get-satisfaction-survey-page.js';
import { renderSatisfactionSurveyPage } from '../satisfaction-survey-page.js';

const ACTION = './t.o.k';
const REASONS = [
  { id: '00000000-0000-7000-8000-0000000000d1', text: 'Slow <reply>' },
  { id: '00000000-0000-7000-8000-0000000000d2', text: 'Rude' },
];
const LOOK = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago' };
const view = (override: Partial<SatisfactionSurveyPageView> = {}): SatisfactionSurveyPageView => ({
  state: 'form', locale: 'es', productName: 'Acme', ticketNumber: 'IBU-42', appearance: LOOK, scale: SatisfactionScale.ONE_TO_FIVE,
  selectedRating: null, lowRatingReasons: [], invalidRating: false, comment: null, changeableUntil: null, ...override,
});
const render = (override: Partial<SatisfactionSurveyPageView> = {}): string => renderSatisfactionSurveyPage(view(override), ACTION);
const textOf = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const optionsOf = (html: string): string[] => [...html.matchAll(/<label class="rating">[\s\S]*?<\/label>/g)].map(([option]) => option);
const namesOf = (html: string): string[] => optionsOf(html).map((option) => textOf(option).trim());

/** ADR-0086 §3, ADR-0163 §7. */
describe('the page of the satisfaction survey', () => {
  it('asks with a POST form, and has no script', () => {
    const html = render({ lowRatingReasons: REASONS });
    expect(html).toContain(`<form method="post" action="${ACTION}">`);
    expect(html).not.toMatch(/<script|\son\w+=/i);
    expect(textOf(html)).toContain('Ticket IBU-42');
  });

  it('asks the question of the product in the language of the page, escaped, also as its title', () => {
    const appearance = { ...LOOK, texts: { es: { ...LOOK.texts.es, surveyQuestion: '¿Qué tal <b>todo</b>?' }, en: LOOK.texts.en } };
    expect(render({ appearance })).toContain('<h1 id="question">¿Qué tal &lt;b&gt;todo&lt;/b&gt;?</h1>');
    expect(render({ appearance })).toContain('<title>¿Qué tal &lt;b&gt;todo&lt;/b&gt;?</title>');
    expect(render({ appearance, locale: 'en' })).toContain('<h1 id="question">How did we help you?</h1>');
  });

  describe('its ratings', () => {
    it.each([
      [SatisfactionScale.THUMBS, 'es', ['Malo', 'Bueno']],
      [SatisfactionScale.ONE_TO_THREE, 'es', ['Mala', 'Regular', 'Buena']],
      [SatisfactionScale.ONE_TO_FIVE, 'es', ['Muy mala', 'Mala', 'Regular', 'Buena', 'Muy buena']],
      [SatisfactionScale.THUMBS, 'en', ['Bad', 'Good']],
      [SatisfactionScale.ONE_TO_THREE, 'en', ['Bad', 'Okay', 'Good']],
      [SatisfactionScale.ONE_TO_FIVE, 'en', ['Very bad', 'Bad', 'Okay', 'Good', 'Very good']],
    ] as const)('names every value of %s in %s for a screen reader, with a face each', (scale, locale, names) => {
      const html = render({ scale, locale });
      expect(namesOf(html)).toEqual(names);
      expect(html.match(/<svg class="face"[^>]*aria-hidden="true"/g)).toHaveLength(names.length);
    });

    it('draws a different face for each value of a scale', () => {
      for (const scale of [SatisfactionScale.THUMBS, SatisfactionScale.ONE_TO_THREE, SatisfactionScale.ONE_TO_FIVE]) {
        const faces = optionsOf(render({ scale })).map((option) => /<svg[\s\S]*<\/svg>/.exec(option)?.[0]);
        expect(new Set(faces).size).toBe(faces.length);
      }
    });

    it('are numbers when the product says so, still named; good or bad always has faces', () => {
      const appearance = { ...LOOK, rating: 'numbers' as const };
      expect(namesOf(render({ appearance }))).toEqual(['1 Muy mala', '2 Mala', '3 Regular', '4 Buena', '5 Muy buena']);
      expect(render({ appearance })).not.toContain('<svg class="face"');
      expect(render({ appearance, scale: SatisfactionScale.THUMBS }).match(/<svg class="face"/g)).toHaveLength(2);
    });

    it('show the names of the ends of the longest scale once, and the name of each value of the others', () => {
      const html = render();
      expect(html).toContain('<p class="ends" aria-hidden="true"><span>Muy mala</span><span>Muy buena</span></p>');
      expect(optionsOf(html).every((option) => option.includes('class="unseen"'))).toBe(true);
      const three = render({ scale: SatisfactionScale.ONE_TO_THREE });
      expect(three).not.toContain('class="ends"');
      expect(three).not.toContain('class="unseen"');
    });

    it('are named as a group after the question, for a screen reader', () => {
      expect(render()).toMatch(/<fieldset class="rate" aria-labelledby="question">/);
    });

    it('are a target of 44 px or more, and the chosen one differs in its background, its border and its weight', () => {
      const html = render();
      const rem = Number(/\.choice \{[^}]*min-height: ([\d.]+)rem/.exec(html)?.[1]);
      expect(rem * 16).toBeGreaterThanOrEqual(44);
      expect(html).toMatch(/\.rating \{[^}]*min-width: 2\.75rem/);
      const chosen = /input:checked \+ \.choice \{([^}]*)\}/.exec(html)?.[1] ?? '';
      for (const property of ['background', 'border-color', 'font-weight']) expect(chosen).toContain(`${property}:`);
    });

    it('start on the one of the link, which is not a vote', () => {
      expect(render({ selectedRating: 4 }).match(/<input type="radio"[^>]*checked>/g)).toEqual([expect.stringContaining('value="4"')]);
      expect(render()).not.toMatch(/<input type="radio"[^>]*checked/);
    });

    it('say what is wrong with one that is not of the scale', () => {
      const html = render({ invalidRating: true });
      expect(html).toContain('<p class="problem" id="rating-problem" role="alert">Elige una calificación válida.</p>');
      expect(html).toContain('<fieldset class="rate" aria-labelledby="question" aria-describedby="rating-problem">');
    });
  });

  describe('its reasons, on the same screen', () => {
    it('are in the form whatever is chosen, escaped, and tell the POST they were offered', () => {
      for (const selectedRating of [null, 1, 5]) {
        const html = render({ lowRatingReasons: REASONS, selectedRating });
        expect(html).toContain('<input type="hidden" name="reasonsOffered" value="1">');
        expect(html).toMatch(/<fieldset class="field reasons"><legend class="name">¿Qué podríamos mejorar\? \(opcional\)<\/legend><label class="option">/);
        expect(html).toContain('Slow &lt;reply&gt;');
      }
    });

    it('show with a low rating only, and always in a browser that cannot tell', () => {
      const html = render({ lowRatingReasons: REASONS });
      expect(html).toMatch(/@supports selector\(:has\(\*\)\) \{\s*\.reasons \{ display: none; \}\s*form:has\(\.low:checked\) \.reasons \{ display: block; \}\s*\}/);
      const low = (scale: SatisfactionScale): string[] => [...render({ scale }).matchAll(/<input type="radio" name="rating" value="(\d)" class="low"/g)].map(([, value = '']) => value);
      expect(low(SatisfactionScale.THUMBS)).toEqual(['0']);
      expect(low(SatisfactionScale.ONE_TO_THREE)).toEqual(['1']);
      expect(low(SatisfactionScale.ONE_TO_FIVE)).toEqual(['1', '2']);
    });

    it('are not there for a product without any', () => {
      expect(render({ selectedRating: 1 })).not.toContain('reasonsOffered');
    });
  });

  describe('the second screen, for a form opened before the update (ADR-0086 §5)', () => {
    const html = render({ state: 'reasons', locale: 'en', selectedRating: 2, lowRatingReasons: REASONS, comment: 'It took <b>days</b>' });

    it('confirms the rating and offers the optional reasons and comment, keeping the rating', () => {
      expect(html).toContain('We recorded your rating.');
      expect(html).toContain('<input type="hidden" name="rating" value="2">');
      expect(html).toContain('<input type="hidden" name="reasonsOffered" value="1">');
      expect(html).toContain('name="reasonId" value="00000000-0000-7000-8000-0000000000d1"');
      expect(html).toContain('>It took &lt;b&gt;days&lt;/b&gt;</textarea>');
      expect(html).not.toContain('type="radio"');
    });

    it('never hides them: it has no rating to choose', () => {
      expect(html).toMatch(/<fieldset class="field"><legend class="name">[^<]+<\/legend><label class="option">/);
    });
  });

  describe('its confirmation', () => {
    it('thanks with the text of the product, and says until when the answer can be changed, and where', () => {
      const appearance = { ...LOOK, texts: { es: { ...LOOK.texts.es, surveyThanks: 'Leemos <i>todo</i>.' }, en: LOOK.texts.en } };
      const html = render({ state: 'thanks', appearance, changeableUntil: new Date('2027-01-05T17:32:00.000Z') });
      expect(html).toContain('<div class="finish"><svg class="tick"');
      expect(html).toContain('<h1>Gracias por tu respuesta</h1>');
      expect(html).toContain('<title>Gracias por tu respuesta</title>');
      expect(html).toContain('Leemos &lt;i&gt;todo&lt;/i&gt;.');
      expect(textOf(html)).toContain('Puedes cambiarla hasta el 5 de enero a las 14:32.');
      expect(html).toContain(`<a href="${ACTION}">Cambiar mi respuesta</a>`);
      expect(html).not.toContain('<form');
    });

    it('does not offer to change an answer that is final', () => {
      const html = render({ state: 'thanks', locale: 'en' });
      expect(textOf(html)).toContain('Thank you for your feedback');
      expect(html).not.toContain('<a ');
    });
  });

  it('says in its title why there is nothing to answer', () => {
    expect(render({ state: 'expired' })).toContain('<h1>Esta encuesta ya no acepta respuestas</h1>');
    expect(render({ state: 'expired' })).toContain('<title>Esta encuesta ya no acepta respuestas</title>');
    const invalid = render({ state: 'invalid', productName: '', ticketNumber: null });
    expect(invalid).toContain('<h1>Este enlace no es válido</h1>');
    expect(textOf(invalid)).toContain('Si necesitas ayuda, responde al correo que recibiste.'); // it has no footer to say it
    for (const state of ['expired', 'invalid'] as const) expect(render({ state })).not.toContain('<form');
  });

  it('wears the look of the product: its colours, its radius and its logo beside its name (ADR-0163 §2)', () => {
    const { light, dark } = LOOK.colors;
    const appearance = { ...LOOK, radius: 3, colors: { light: { ...light, accent: parseHexColor('#0f766e').unwrap() }, dark }, logo: { light: 'https://desk.example.com/logo', dark: null } };
    const html = render({ appearance });
    expect(html).toContain('--accent: #0f766e;');
    expect(html).toContain('--radius: 3px;');
    expect(html).toContain('<header><img src="https://desk.example.com/logo" alt=""><span>Acme</span></header>');
  });

  it('counts the padding in the width of the comment, so it never passes the edge of a phone', () => {
    expect(render()).toMatch(/\* \{ box-sizing: border-box; \}/);
  });
});
