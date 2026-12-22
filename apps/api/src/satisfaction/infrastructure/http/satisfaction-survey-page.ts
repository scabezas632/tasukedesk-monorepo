import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { publicPageMoment } from '../../../shared/infrastructure/http/public-page-moment.js';
import { renderConfirmation, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import { PublicPageRating } from '../../../shared/kernel/public-page-options.js';
import { isLowRating, SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyPageView } from '../../application/get-satisfaction-survey-page.js';
import { namedRatingsOf, surveyCopyOf } from './satisfaction-survey-page.copy.js';
import type { NamedRating } from './satisfaction-survey-page.copy.js';

/** ADR-0086 §3, ADR-0163 §7: the page of a survey as HTML, with no script. `address` is the page's own. Every text that is not ours is escaped. */
export function renderSatisfactionSurveyPage(view: SatisfactionSurveyPageView, address: string): string {
  const { locale, productName, appearance } = view;
  const { title, main } = contentOf(view, address);
  return renderPublicPage({ locale, title, productName, appearance }, main);
}

function contentOf(view: SatisfactionSurveyPageView, address: string): { readonly title: string; readonly main: string } {
  const copy = surveyCopyOf(view.locale);
  const question = view.appearance.texts[view.locale].surveyQuestion;
  switch (view.state) {
    case 'invalid':
      return { title: copy.invalid, main: `<h1>${escapeHtml(copy.invalid)}</h1><p class="message">${escapeHtml(copy.invalidNext)}</p>` };
    case 'expired':
      return { title: copy.expired, main: `<h1>${escapeHtml(copy.expired)}</h1>${ticketLine(view)}` };
    case 'thanks':
      return { title: copy.thanks, main: thanksOf(view, address) };
    case 'reasons':
      return { title: question, main: reasonsForm(view, question, address) };
    case 'form':
      return { title: question, main: ratingForm(view, question, address) };
  }
}

/** ADR-0163 §7: the reasons are on the same screen, shown by a low rating with CSS alone; the marker tells the POST they were, so it never asks for them again. */
function ratingForm(view: SatisfactionSurveyPageView, question: string, address: string): string {
  const copy = surveyCopyOf(view.locale);
  const ratings = namedRatingsOf(view.scale, view.locale);
  const ends = view.scale === SatisfactionScale.ONE_TO_FIVE ? `<p class="ends" aria-hidden="true"><span>${escapeHtml(ratings.at(0)?.name ?? '')}</span><span>${escapeHtml(ratings.at(-1)?.name ?? '')}</span></p>` : '';
  const problem = view.invalidRating ? `<p class="problem" id="rating-problem" role="alert">${escapeHtml(copy.invalidRating)}</p>` : '';
  return `<h1 id="question">${escapeHtml(question)}</h1>${ticketLine(view)}${problem}
<form method="post" action="${escapeHtml(address)}">
  <fieldset class="rate" aria-labelledby="question"${view.invalidRating ? ' aria-describedby="rating-problem"' : ''}><div class="ratings">${ratings.map((rating, index) => optionOf(rating, faceOf(index, ratings.length), view)).join('')}</div>${ends}</fieldset>
  ${reasonsFieldset(view, 'field reasons')}
  ${commentField(view)}
  <p><button type="submit">${escapeHtml(copy.submit)}</button></p>
</form>`;
}

/** One value, as a card: its face or its number, and its name, which the longest scale has no room to show. */
function optionOf({ value, name }: NamedRating, face: string, { scale, appearance, selectedRating }: SatisfactionSurveyPageView): string {
  const numbered = appearance.rating === PublicPageRating.NUMBERS && scale !== SatisfactionScale.THUMBS;
  const css = isLowRating(scale, value) ? ' class="low"' : '';
  const drawn = numbered ? `<span class="number">${String(value)}</span> ` : face;
  const named = `<span${scale === SatisfactionScale.ONE_TO_FIVE ? ' class="unseen"' : ''}>${escapeHtml(name)}</span>`;
  return `<label class="rating"><input type="radio" name="rating" value="${String(value)}"${css} required${selectedRating === value ? ' checked' : ''}><span class="choice">${drawn}${named}</span></label>`;
}

/** From the worst to the best: the ends of the longest scale have an open mouth, so they are not taken for the value beside them. */
const MOUTHS = [
  '<path class="open" d="M10.5 24Q16 14.5 21.5 24Z"/>',
  '<path d="M10.5 22.5Q16 17 21.5 22.5"/>',
  '<path d="M11 21h10"/>',
  '<path d="M10.5 19.5Q16 25 21.5 19.5"/>',
  '<path class="open" d="M10 18.5Q16 28.5 22 18.5Z"/>',
] as const;

/** The face of the value at `index` of a scale of `count`: a shorter scale leaves out the ends, then the middle. */
function faceOf(index: number, count: number): string {
  const mouths = count === MOUTHS.length ? MOUTHS : count === 3 ? MOUTHS.slice(1, 4) : [MOUTHS[1], MOUTHS[3]];
  return `<svg class="face" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13"/><path d="M11.5 11.5v2M20.5 11.5v2"/>${mouths[index] ?? ''}</svg>`;
}

/** ADR-0086 §5: for a low rating sent by a form that did not offer the reasons; the rating travels as a hidden field. */
function reasonsForm(view: SatisfactionSurveyPageView, question: string, address: string): string {
  const copy = surveyCopyOf(view.locale);
  return `<h1>${escapeHtml(question)}</h1>${ticketLine(view)}<p class="message" role="status">${escapeHtml(copy.recorded)}</p>
<form method="post" action="${escapeHtml(address)}">
  <input type="hidden" name="rating" value="${String(view.selectedRating ?? '')}">
  ${reasonsFieldset(view, 'field')}
  ${commentField(view)}
  <p><button type="submit">${escapeHtml(copy.sendDetails)}</button></p>
</form>`;
}

/** The reasons, plus the marker that tells the POST they were offered (a low rating without any is then not asked again). */
function reasonsFieldset({ lowRatingReasons, locale }: SatisfactionSurveyPageView, css: string): string {
  if (lowRatingReasons.length === 0) return '';
  const options = lowRatingReasons
    .map((reason) => `<label class="option"><input type="checkbox" name="reasonId" value="${escapeHtml(reason.id)}"> <span>${escapeHtml(reason.text)}</span></label>`)
    .join('');
  return `<input type="hidden" name="reasonsOffered" value="1"><fieldset class="${css}"><legend class="name">${escapeHtml(surveyCopyOf(locale).reasons)}</legend>${options}</fieldset>`;
}

function commentField(view: SatisfactionSurveyPageView): string {
  return `<label class="name" for="comment">${escapeHtml(surveyCopyOf(view.locale).comment)}</label>
  <textarea id="comment" name="comment" maxlength="1000">${escapeHtml(view.comment ?? '')}</textarea>`;
}

/** ADR-0163 §6, §7: what the product says, and until when the answer may be changed. */
function thanksOf(view: SatisfactionSurveyPageView, address: string): string {
  const copy = surveyCopyOf(view.locale);
  const { texts, timeZone } = view.appearance;
  const change = view.changeableUntil === null ? '' : `<p>${escapeHtml(copy.changeUntil(publicPageMoment(view.changeableUntil, view.locale, timeZone)))}</p><p><a href="${escapeHtml(address)}">${escapeHtml(copy.change)}</a></p>`;
  return renderConfirmation(copy.thanks, `${ticketLine(view)}<p>${escapeHtml(texts[view.locale].surveyThanks)}</p>${change}`);
}

const ticketLine = ({ ticketNumber, locale }: SatisfactionSurveyPageView): string => (ticketNumber === null ? '' : `<p class="ticket">${escapeHtml(surveyCopyOf(locale).ticket(ticketNumber))}</p>`);
