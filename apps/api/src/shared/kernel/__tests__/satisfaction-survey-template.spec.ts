import { describe, expect, it } from 'vitest';
import { parseSatisfactionSurveyTemplate, renderSatisfactionSurveyTemplate } from '../satisfaction-survey-template.js';

describe('satisfaction survey template (ADR-0086 §2)', () => {
  const ok = 'Ticket {{ticket.number}} — {{survey.link}} — {{product.name}} — {{contact.firstName}}';

  it('requires survey.link in the template', () => {
    expect(parseSatisfactionSurveyTemplate('Hi {{ticket.number}}').unwrapErr()).toBe('SURVEY_LINK_REQUIRED');
    expect(parseSatisfactionSurveyTemplate(ok).unwrap()).toBe(ok);
  });

  it('renders allowed fields only', () => {
    const rendered = renderSatisfactionSurveyTemplate(ok, {
      ticketNumber: 'IBU-1',
      productName: 'Acme',
      contactFirstName: 'Jane',
      surveyLink: 'https://api.example/s/abc',
    });
    expect(rendered).toContain('IBU-1');
    expect(rendered).toContain('https://api.example/s/abc');
    expect(rendered).not.toContain('{{');
  });
});
