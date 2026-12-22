import { describe, expect, it } from 'vitest';
import { parseHexColor } from '../../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import { renderSatisfactionSurveyPage } from '../satisfaction-survey-page.js';

describe('renderSatisfactionSurveyPage (ADR-0086 §3)', () => {
  it('renders a POST form and never embeds scripts', () => {
    const html = renderSatisfactionSurveyPage(
      {
        state: 'form',
        locale: 'es',
        productName: 'Acme',
        ticketNumber: 'IBU-42',
        appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE,
        scale: SatisfactionScale.ONE_TO_FIVE,
        selectedRating: 4,
        lowRatingReasons: [],
        showReasons: false,
        invalidRating: false,
        comment: null,
      },
      '/v1/public/satisfaction-surveys/token',
    );
    expect(html).toContain('method="post"');
    expect(html).toContain('name="rating"');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('¿Cómo te atendimos?');
  });
  const reasonsView = {
    state: 'reasons' as const,
    locale: 'en' as const,
    productName: 'Acme',
    ticketNumber: 'IBU-42',
    appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE,
    scale: SatisfactionScale.ONE_TO_FIVE,
    selectedRating: 2,
    lowRatingReasons: [
      { id: '00000000-0000-7000-8000-0000000000d1', text: 'Slow <reply>' },
      { id: '00000000-0000-7000-8000-0000000000d2', text: 'Rude' },
    ],
    showReasons: true,
    invalidRating: false,
    comment: 'It took <b>days</b>',
  };

  it('after a low rating, confirms it and offers the optional reasons and comment, keeping the rating (ADR-0086 §5)', () => {
    const html = renderSatisfactionSurveyPage(reasonsView, '/v1/public/satisfaction-surveys/token');
    expect(html).toContain('We recorded your rating.');
    expect(html).toContain('<input type="hidden" name="rating" value="2">');
    expect(html).toContain('<input type="hidden" name="reasonsOffered" value="1">');
    expect(html).toContain('name="reasonId" value="00000000-0000-7000-8000-0000000000d1"');
    expect(html).toContain('Slow &lt;reply&gt;');
    expect(html).toContain('Rude');
    expect(html).toContain('>It took &lt;b&gt;days&lt;/b&gt;</textarea>');
    expect(html).not.toContain('type="radio"');
    expect(html).not.toMatch(/<script/i);
  });

  it('marks the reasons as offered when the first form already lists them (a low rating from the e-mail link)', () => {
    const html = renderSatisfactionSurveyPage({ ...reasonsView, state: 'form', comment: null }, '/v1/public/satisfaction-surveys/token');
    expect(html).toContain('type="radio"');
    expect(html).toContain('<input type="hidden" name="reasonsOffered" value="1">');
    expect(renderSatisfactionSurveyPage({ ...reasonsView, state: 'form', showReasons: false, comment: null }, '/t')).not.toContain('reasonsOffered');
  });

  it('names the group of ratings after the question, for a screen reader (ADR-0163)', () => {
    const html = renderSatisfactionSurveyPage({ ...reasonsView, state: 'form', showReasons: false }, '/v1/public/satisfaction-surveys/token');
    const id = /<fieldset class="ratings" aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(`<h1 id="${String(id)}">How did we help you?</h1>`);
  });

  it('counts the padding in the width of the comment, so it never passes the edge of a phone (ADR-0163)', () => {
    const html = renderSatisfactionSurveyPage(reasonsView, '/v1/public/satisfaction-surveys/token');
    expect(html).toMatch(/\* \{ box-sizing: border-box; \}/);
  });

  it('wears the brand of the product: its colours, its radius and its logo beside its name (ADR-0163 §2)', () => {
    const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
    const accent = parseHexColor('#0f766e').unwrap();
    const appearance = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, radius: 3, colors: { light: { ...light, accent }, dark }, logo: { light: 'https://desk.example.com/logo', dark: null } };
    const html = renderSatisfactionSurveyPage({ ...reasonsView, appearance }, '/t');
    expect(html).toContain('--accent: #0f766e;');
    expect(html).toContain('--radius: 3px;');
    expect(html).toContain('<header><img src="https://desk.example.com/logo" alt=""><span>Acme</span></header>');
  });

  it('names the group of reasons, for a screen reader', () => {
    expect(renderSatisfactionSurveyPage(reasonsView, '/t')).toMatch(/<fieldset class="field"><legend class="name">[^<]+<\/legend><label class="option">/);
  });
});
