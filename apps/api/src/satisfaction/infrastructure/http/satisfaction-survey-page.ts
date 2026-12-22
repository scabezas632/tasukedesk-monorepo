import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import { ratingLabelOf, ratingValuesFor, surveyCopyOf } from './satisfaction-survey-page.copy.js';
import type { SatisfactionSurveyPageView } from '../../application/get-satisfaction-survey-page.js';

function layout(body: string, view: SatisfactionSurveyPageView): string {
  return renderPublicPage({ locale: view.locale, title: surveyCopyOf(view.locale).title, productName: view.productName, appearance: view.appearance }, body);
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
      return `<label class="rating"><input type="radio" name="rating" value="${value}" required${checked}><span>${escapeHtml(ratingLabelOf(view.scale, value, view.locale))}</span></label>`;
    })
    .join('');
  const error = view.invalidRating ? `<p class="problem">${escapeHtml(copy.invalidRating)}</p>` : '';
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
    .map((reason) => `<label class="option"><input type="checkbox" name="reasonId" value="${escapeHtml(reason.id)}"> ${escapeHtml(reason.text)}</label>`)
    .join('');
  return `<input type="hidden" name="reasonsOffered" value="1"><fieldset class="field"><legend class="name">${escapeHtml(surveyCopyOf(view.locale).reasons)}</legend>${options}</fieldset>`;
}

function commentField(view: SatisfactionSurveyPageView): string {
  return `<label class="name" for="comment">${escapeHtml(surveyCopyOf(view.locale).comment)}</label>
  <textarea id="comment" name="comment" maxlength="1000">${escapeHtml(view.comment ?? '')}</textarea>`;
}

function ticketLine(view: SatisfactionSurveyPageView): string {
  if (view.ticketNumber === null) return '';
  return `<p class="ticket">${escapeHtml(surveyCopyOf(view.locale).ticket(view.ticketNumber))}</p>`;
}
