import { describe, expect, it } from 'vitest';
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
        accentColor: '#1e3a8a',
        scale: SatisfactionScale.ONE_TO_FIVE,
        selectedRating: 4,
        lowRatingReasons: [],
        showReasons: false,
        invalidRating: false,
      },
      '/v1/public/satisfaction-surveys/token',
    );
    expect(html).toContain('method="post"');
    expect(html).toContain('name="rating"');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('¿Cómo te atendimos?');
  });
});
