import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { ratingLabelOf, ratingValuesFor, surveyCopyOf } from './satisfaction-survey-page.copy.js';
import type { SatisfactionSurveyPageView } from '../../application/get-satisfaction-survey-page.js';

function layout(body: string, view: SatisfactionSurveyPageView): string {
  const title = surveyCopyOf(view.locale).title;
  const product = escapeHtml(view.productName);
  return `<!DOCTYPE html>
<html lang="${view.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --accent: ${escapeHtml(view.accentColor)}; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 32rem; padding: 0 1rem; color: #1c1917; }
    h1 { font-size: 1.35rem; margin-bottom: 0.25rem; }
    .product { color: #57534e; margin-bottom: 1.5rem; }
    .ticket { font-size: 0.9rem; color: #78716c; }
    fieldset { border: 0; padding: 0; margin: 0 0 1rem; }
    .ratings { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .ratings label { border: 1px solid #d6d3d1; border-radius: 0.5rem; padding: 0.5rem 0.75rem; cursor: pointer; }
    .ratings input { margin-right: 0.35rem; }
    .ratings input:checked + span { font-weight: 600; color: var(--accent); }
    textarea { width: 100%; min-height: 5rem; font: inherit; padding: 0.5rem; border-radius: 0.5rem; border: 1px solid #d6d3d1; }
    button { background: var(--accent); color: #fff; border: 0; border-radius: 0.5rem; padding: 0.65rem 1rem; font: inherit; cursor: pointer; }
    .message { padding: 1rem; border-radius: 0.5rem; background: #f5f5f4; }
    .error { color: #b91c1c; margin-bottom: 0.75rem; }
    .reasons label { display: block; margin: 0.35rem 0; }
  </style>
</head>
<body>
  ${view.productName === '' ? '' : `<p class="product">${product}</p>`}
  ${body}
</body>
</html>`;
}

export function renderSatisfactionSurveyPage(view: SatisfactionSurveyPageView, formAction: string): string {
  const copy = surveyCopyOf(view.locale);
  if (view.state === 'invalid') return layout(`<div class="message"><p>${escapeHtml(copy.invalid)}</p></div>`, view);
  if (view.state === 'expired') return layout(`<h1>${escapeHtml(copy.title)}</h1>${ticketLine(view)}<div class="message"><p>${escapeHtml(copy.expired)}</p></div>`, view);
  if (view.state === 'thanks') return layout(`<h1>${escapeHtml(copy.title)}</h1>${ticketLine(view)}<div class="message"><p>${escapeHtml(copy.thanks)}</p></div>`, view);
  if (view.state === 'reasons') return layout(reasonsForm(view, formAction), view);

  const ratings = ratingValuesFor(view.scale)
    .map((value) => {
      const checked = view.selectedRating === value ? ' checked' : '';
      return `<label><input type="radio" name="rating" value="${value}" required${checked}><span>${escapeHtml(ratingLabelOf(view.scale, value, view.locale))}</span></label>`;
    })
    .join('');
  const error = view.invalidRating ? `<p class="error">${escapeHtml(copy.invalidRating)}</p>` : '';
  const form = `<h1 id="question">${escapeHtml(copy.title)}</h1>${ticketLine(view)}${error}
<form method="post" action="${escapeHtml(formAction)}">
  <fieldset class="ratings" aria-labelledby="question">${ratings}</fieldset>
  ${view.showReasons ? reasonsFieldset(view) : ''}
  ${commentField(view)}
  <p><button type="submit">${escapeHtml(copy.submit)}</button></p>
</form>`;
  return layout(form, view);
}

/** ADR-0086 §5: after a low rating, the confirmation offers the optional reasons and comment; the rating travels as a hidden field. */
function reasonsForm(view: SatisfactionSurveyPageView, formAction: string): string {
  const copy = surveyCopyOf(view.locale);
  return `<h1>${escapeHtml(copy.title)}</h1>${ticketLine(view)}<div class="message"><p>${escapeHtml(copy.recorded)}</p></div>
<form method="post" action="${escapeHtml(formAction)}">
  <input type="hidden" name="rating" value="${String(view.selectedRating ?? '')}">
  ${reasonsFieldset(view)}
  ${commentField(view)}
  <p><button type="submit">${escapeHtml(copy.sendDetails)}</button></p>
</form>`;
}

/** The reasons, plus the marker that tells the POST they were offered (a low rating without any is then not asked again). */
function reasonsFieldset(view: SatisfactionSurveyPageView): string {
  if (view.lowRatingReasons.length === 0) return '';
  const options = view.lowRatingReasons
    .map((reason) => `<label><input type="checkbox" name="reasonId" value="${escapeHtml(reason.id)}"> ${escapeHtml(reason.text)}</label>`)
    .join('');
  return `<input type="hidden" name="reasonsOffered" value="1"><div class="reasons"><p>${escapeHtml(surveyCopyOf(view.locale).reasons)}</p>${options}</div>`;
}

function commentField(view: SatisfactionSurveyPageView): string {
  return `<label for="comment">${escapeHtml(surveyCopyOf(view.locale).comment)}</label>
  <textarea id="comment" name="comment" maxlength="1000">${escapeHtml(view.comment ?? '')}</textarea>`;
}

function ticketLine(view: SatisfactionSurveyPageView): string {
  if (view.ticketNumber === null) return '';
  return `<p class="ticket">${escapeHtml(surveyCopyOf(view.locale).ticket(view.ticketNumber))}</p>`;
}
