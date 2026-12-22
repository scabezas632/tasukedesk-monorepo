import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { publicPageMoment } from '../../../shared/infrastructure/http/public-page-moment.js';
import { renderConfirmation, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { FieldRequestPageField, FieldRequestPageView } from '../../application/get-field-request-page.js';
import { attachmentCategoryOf } from '../../domain/attachment-category.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import { FIELD_NAME_PREFIX } from './field-request.http.js';
import { fieldRequestCopyOf, problemTextOf } from './field-request-page.copy.js';
import type { FieldRequestPageCopy } from './field-request-page.copy.js';

export interface FieldRequestPageOptions {
  /** Where the form is sent: the page's own address. */
  readonly action: string;
  readonly allowedTypes: readonly AttachmentType[];
  readonly maxFileBytes: number;
  /** A part of what was just sent was saved, and the rest was refused. */
  readonly partlySaved?: boolean;
  /** What was just sent could not be read. */
  readonly unreadable?: boolean;
}

const MAX_TEXT_LENGTH = 500;
const MEGABYTE = 1024 * 1024;

/**
 * ADR-0145 §6, ADR-0163 §8: the page of a request as HTML, with no script. Required fields are said and not enforced by the browser: the customer may send a part of them and
 * come back for the rest. Every text that is not ours is escaped.
 */
export function renderFieldRequestPage(view: FieldRequestPageView, options: FieldRequestPageOptions): string {
  const copy = fieldRequestCopyOf(view.locale);
  const title = view.state === 'COMPLETE' ? copy.completeTitle : view.state === 'UNAVAILABLE' ? copy.unavailableTitle : view.appearance.texts[view.locale].formTitle;
  const ticket = view.ticketNumber === null ? '' : `<p class="ticket">${escapeHtml(copy.ticket(view.ticketNumber))}</p>`;
  const main = view.state === 'COMPLETE' ? renderConfirmation(title, `${ticket}<p>${escapeHtml(view.saved ? copy.completeAfterSending : copy.complete)} ${escapeHtml(copy.closeNow)}</p>`) : `<h1>${escapeHtml(title)}</h1>
  ${ticket}
  ${messagesOf(view, options, copy)}
  ${formOf(view, options, copy)}`;
  return renderPublicPage({ locale: view.locale, title, productName: view.productName, appearance: view.appearance }, main);
}

/** What has to be corrected, with a link to each field. The page starts on it (`autofocus`): a screen reader says it, and the keyboard goes on from there. */
function alertOf(view: FieldRequestPageView, { unreadable, partlySaved }: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const refused = unreadable === true ? [] : [...view.required, ...view.optional].filter((field) => field.problem !== null);
  if (unreadable !== true && refused.length === 0) return '';
  const said = unreadable === true ? copy.unreadable : partlySaved === true ? copy.partlySaved : copy.review;
  const list = refused.length === 0 ? '' : `<ul>${refused.map(({ key, definition }) => `<li><a href="#${key}">${escapeHtml(definition.label)}</a></li>`).join('')}</ul>`;
  return `<div class="message alert" role="alert" tabindex="-1" autofocus><p>${escapeHtml(said)}</p>${list}</div>`;
}

const DONE_ICON = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** One message at a time, and until when the link serves while there is something to complete (ADR-0163 §8). A thanks looks like one, not like the intro. */
function messagesOf(view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  if (view.state === 'UNAVAILABLE') return `<p class="message">${escapeHtml(copy.unavailable)}</p>`;
  const until = view.expiresAt === null ? '' : copy.until(publicPageMoment(view.expiresAt, view.locale, view.appearance.timeZone));
  const alert = alertOf(view, options, copy);
  if (view.state === 'ENOUGH') {
    return `${alert}<div class="message done" role="status">${DONE_ICON}<p>${escapeHtml(view.saved ? copy.enoughAfterSending : copy.enough)}</p></div><p class="help">${escapeHtml(until)}</p>`;
  }
  if (alert !== '') return `${alert}<p class="help">${escapeHtml(until)}</p>`;
  if (view.saved) return `<p class="message" role="status">${escapeHtml(sentencesOf(copy.stillMissing, until))}</p>`;
  const inParts = view.required.length + view.optional.length > 1 ? copy.inParts : '';
  return `<p class="intro">${escapeHtml(view.appearance.texts[view.locale].formIntro)}</p><p class="message">${escapeHtml(sentencesOf(inParts, until))}</p>`;
}

const sentencesOf = (...sentences: readonly string[]): string => sentences.filter((sentence) => sentence !== '').join(' ');

function formOf(view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  if (view.state !== 'FORM' && view.state !== 'ENOUGH') return '';
  const draw = (fields: readonly FieldRequestPageField[], required: boolean): string => fields.map((field) => fieldOf(field, required, view, options, copy)).join('\n');
  const required = view.required.length === 0 ? '' : `<h2>${escapeHtml(copy.requiredTitle)}</h2>\n${draw(view.required, true)}`;
  const optional = view.optional.length === 0 ? '' : `<h2>${escapeHtml(copy.optionalTitle)}</h2>\n${draw(view.optional, false)}`;
  const takesFiles = [...view.required, ...view.optional].some(({ definition }) => definition.type === 'FILE');
  return `<form method="post" action="${escapeHtml(options.action)}" enctype="multipart/form-data" novalidate>
${required}
${optional}
${takesFiles ? `<p class="help" id="send-help">${escapeHtml(copy.filesTakeTime)}</p>` : ''}
<p><button type="submit"${takesFiles ? ' aria-describedby="send-help"' : ''}>${escapeHtml(copy.send)}</button></p>
</form>`;
}

/** A field with its name, its help, its control and what is wrong with it, tied together for a screen reader. */
function fieldOf(field: FieldRequestPageField, required: boolean, view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const { key, definition, problem } = field;
  const help = [definition.help ?? '', definition.type === 'FILE' ? fileHelpOf(field, options, copy) : ''].filter((text) => text !== '').join(' ');
  const describedBy = [help === '' ? '' : `${key}-help`, problem === null ? '' : `${key}-problem`].filter((id) => id !== '').join(' ');
  const state = `${required ? ' aria-required="true"' : ''}${problem === null ? '' : ' aria-invalid="true"'}${describedBy === '' ? '' : ` aria-describedby="${describedBy}"`}`;
  // The title over them says these are required; to a screen reader each control says it, but for a group of boxes and a file picker, which cannot.
  const unsaid = required && (definition.type === 'MULTI_SELECT' || definition.type === 'FILE');
  const name = `${escapeHtml(definition.label)}${unsaid ? `<span class="unseen"> (${escapeHtml(copy.required)})</span>` : ''}`;
  const helpLine = help === '' ? '' : `<p class="help" id="${key}-help">${escapeHtml(help)}</p>`;
  const problemLine = problem === null ? '' : `<p class="problem" id="${key}-problem">${escapeHtml(problemTextOf(view.locale, definition.type, problem))}</p>`;
  const css = `field${problem === null ? '' : ' invalid'}`;
  if (definition.type === 'CHECKBOX' || definition.type === 'MULTI_SELECT') {
    const group = definition.type === 'CHECKBOX' ? 'radiogroup' : 'group';
    const attributes = group === 'radiogroup' ? state : state.replace(' aria-required="true"', '').replace(' aria-invalid="true"', ''); // neither is defined for a plain group
    return `<fieldset class="${css}" role="${group}"${attributes}><legend class="name">${name}</legend>${helpLine}${choicesOf(field, required, copy)}${problemLine}</fieldset>`;
  }
  return `<div class="${css}"><label class="name" for="${key}">${name}</label>${helpLine}${controlOf(field, state, options, copy)}${problemLine}</div>`;
}

/** The first one has the id of the field, where the list of what to correct leads. */
function choicesOf({ key, definition, typed }: FieldRequestPageField, required: boolean, copy: FieldRequestPageCopy): string {
  const draw = (type: 'radio' | 'checkbox', options: readonly { readonly value: string; readonly label: string }[], chosen: (value: string) => boolean): string =>
    options
      .map(({ value, label }, index) => `<label class="option"><input type="${type}" name="${FIELD_NAME_PREFIX}${key}" value="${escapeHtml(value)}"${chosen(value) ? ' checked' : ''}${index === 0 ? ` id="${key}"` : ''}> <span>${escapeHtml(label)}</span></label>`)
      .join('');
  if (definition.type !== 'CHECKBOX') return draw('checkbox', definition.options, (value) => typed.includes(value));
  const answers = [{ value: 'true', label: copy.yes }, { value: 'false', label: copy.no }];
  if (required) return draw('radio', answers, (value) => typed.includes(value));
  // A radio that was chosen cannot be taken back: an optional one needs a way out, and a blank answer is none.
  const answered = answers.some(({ value }) => typed.includes(value));
  return draw('radio', [...answers, { value: '', label: copy.unanswered }], (value) => (value === '' ? !answered : typed.includes(value)));
}

function controlOf({ key, definition, typed }: FieldRequestPageField, state: string, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const name = `id="${key}" name="${FIELD_NAME_PREFIX}${key}"`;
  const value = escapeHtml(typed[0] ?? '');
  switch (definition.type) {
    case 'FILE':
      return `<input type="file" ${name}${(definition.maxFiles ?? 1) > 1 ? ' multiple' : ''} accept="${extensionsOf(definition.accepts ?? [], options.allowedTypes)}"${state}>`;
    case 'SELECT':
      return `<select ${name}${state}><option value="">${escapeHtml(copy.chooseOne)}</option>${definition.options
        .map((option) => `<option value="${escapeHtml(option.value)}"${typed[0] === option.value ? ' selected' : ''}>${escapeHtml(option.label)}</option>`)
        .join('')}</select>`;
    case 'DATE':
      return `<input type="date" ${name} value="${value}"${state}>`;
    case 'NUMBER':
      return `<input type="text" ${name} inputmode="decimal" autocomplete="off" value="${value}"${state}>`;
    default:
      return `<input type="text" ${name} maxlength="${String(MAX_TEXT_LENGTH)}" value="${value}"${state}>`;
  }
}

function fileHelpOf({ definition }: FieldRequestPageField, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const accepts = definition.accepts ?? [];
  const limits = copy.files(definition.maxFiles ?? 1, Math.floor(options.maxFileBytes / MEGABYTE));
  return accepts.length === 0 ? limits : `${limits} ${copy.fileTypes(accepts.map((category) => copy.categories[category]).join(', '))}`;
}

/** What the file picker offers: the types the installation takes, of the categories of the field. Only a help: what decides is the content of the file. */
function extensionsOf(accepts: readonly string[], allowedTypes: readonly AttachmentType[]): string {
  return allowedTypes
    .filter((type) => accepts.length === 0 || accepts.includes(attachmentCategoryOf(type)))
    .flatMap((type) => (type === AttachmentType.JPEG ? ['.jpg', '.jpeg'] : [`.${type}`]))
    .join(',');
}
