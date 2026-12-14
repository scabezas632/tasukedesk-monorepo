import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import type { FieldRequestPageField, FieldRequestPageView } from '../../application/get-field-request-page.js';
import { WidgetTheme } from '../../../shared/kernel/widget-appearance.js';
import type { PublicPageAppearance } from '../../application/ports/public-page-appearance.directory.js';
import { attachmentCategoryOf } from '../../domain/attachment-category.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import { FIELD_NAME_PREFIX } from './field-request.http.js';
import { fieldRequestCopyOf, problemTextOf } from './field-request-page.copy.js';
import type { FieldRequestPageCopy } from './field-request-page.copy.js';
import { DARK_SCHEME, styleOf } from './field-request-page.style.js';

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
 * ADR-0145 §6: the page of a request as HTML, with no script. Required fields are marked and not enforced by the browser: the customer may send a part of them and come back
 * for the rest. Every text that is not ours is escaped.
 */
export function renderFieldRequestPage(view: FieldRequestPageView, options: FieldRequestPageOptions): string {
  const copy = fieldRequestCopyOf(view.locale);
  const title = view.state === 'COMPLETE' ? copy.completeTitle : view.state === 'UNAVAILABLE' ? copy.unavailableTitle : copy.title;
  const alert = view.state === 'UNAVAILABLE' ? '' : alertOf(view, options, copy);
  return `<!DOCTYPE html>
<html lang="${view.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>${styleOf(view.appearance)}</style>
</head>
<body>
<div class="card">
${view.productName === '' ? '' : `<header>${logoOf(view.appearance)}<span>${escapeHtml(view.productName)}</span></header>`}
<main>
  <h1>${escapeHtml(title)}</h1>
  ${view.ticketNumber === null ? '' : `<p class="ticket">${escapeHtml(copy.ticket(view.ticketNumber))}</p>`}
  ${alert}
  ${alert !== '' && view.state === 'FORM' ? '' : messageOf(view, copy)}
  ${formOf(view, options, copy)}
</main>
</div>
</body>
</html>`;
}

/** The logo of the theme the page is in, a missing one being the other, as in the widget (ADR-0107 §21). The product's name is beside it, so to a screen reader it is decoration. */
function logoOf({ logo, theme }: PublicPageAppearance): string {
  const light = logo.light ?? logo.dark;
  const dark = logo.dark ?? logo.light;
  const shown = theme === WidgetTheme.DARK ? dark : light;
  if (shown === null) return '';
  const image = `<img src="${escapeHtml(shown)}" alt="">`;
  return theme === WidgetTheme.AUTO && dark !== null && dark !== shown ? `<picture><source media="${DARK_SCHEME}" srcset="${escapeHtml(dark)}">${image}</picture>` : image;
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

/** How it goes: a thanks looks like one, not like the intro. */
function messageOf(view: FieldRequestPageView, copy: FieldRequestPageCopy): string {
  const said = messageTextOf(view, copy);
  return view.state === 'ENOUGH' || view.state === 'COMPLETE' ? `<div class="message done" role="status">${DONE_ICON}<p>${escapeHtml(said)}</p></div>` : `<p class="message" role="status">${escapeHtml(said)}</p>`;
}

function messageTextOf({ state, saved, required, optional }: FieldRequestPageView, copy: FieldRequestPageCopy): string {
  switch (state) {
    case 'FORM':
      return saved ? copy.stillMissing : required.length + optional.length > 1 ? `${copy.intro} ${copy.inParts}` : copy.intro;
    case 'ENOUGH':
      return saved ? copy.enoughAfterSending : copy.enough;
    case 'COMPLETE':
      return `${saved ? copy.completeAfterSending : copy.complete} ${copy.closeNow}`;
    case 'UNAVAILABLE':
      return copy.unavailable;
  }
}

function formOf(view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  if (view.state !== 'FORM' && view.state !== 'ENOUGH') return '';
  const draw = (fields: readonly FieldRequestPageField[], required: boolean): string => fields.map((field) => fieldOf(field, required, view, options, copy)).join('\n');
  const optional = view.optional.length === 0 ? '' : `<h2>${escapeHtml(copy.optionalTitle)}</h2>\n${draw(view.optional, false)}`;
  const takesFiles = [...view.required, ...view.optional].some(({ definition }) => definition.type === 'FILE');
  return `<form method="post" action="${escapeHtml(options.action)}" enctype="multipart/form-data" novalidate>
${draw(view.required, true)}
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
  const name = `${escapeHtml(definition.label)}${required ? ` <span class="mark">${escapeHtml(copy.required)}</span>` : ''}`;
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
