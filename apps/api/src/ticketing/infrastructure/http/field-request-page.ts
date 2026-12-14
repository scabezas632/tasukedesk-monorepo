import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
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

const STYLE = `
    body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 36rem; padding: 0 1rem; color: #1c1917; line-height: 1.5; }
    h1 { font-size: 1.35rem; margin: 0 0 .25rem; }
    h2 { font-size: 1.05rem; margin: 2rem 0 1rem; padding-top: 1.25rem; border-top: 1px solid #d6d3d1; }
    .product, .ticket, .help { color: #57534e; }
    .ticket, .help { font-size: .9rem; margin: 0 0 .35rem; }
    .field { border: 0; margin: 0 0 1.25rem; padding: 0; min-width: 0; }
    .name { display: block; font-weight: 600; margin-bottom: .25rem; padding: 0; overflow-wrap: anywhere; }
    .mark { font-weight: 400; font-size: .85rem; color: #57534e; margin-left: .35rem; }
    input[type=text], input[type=date], select { box-sizing: border-box; width: 100%; font: inherit; padding: .55rem; border: 1px solid #78716c; border-radius: .5rem; background: #fff; color: inherit; }
    input[type=file] { max-width: 100%; font: inherit; }
    .option { display: block; padding: .3rem 0; overflow-wrap: anywhere; }
    .invalid input, .invalid select { border-color: #b91c1c; }
    .problem { color: #b91c1c; margin: .25rem 0 0; }
    .message { padding: .75rem 1rem; border-radius: .5rem; background: #f5f5f4; margin: 1rem 0; }
    .alert { background: #fef2f2; color: #991b1b; }
    button { background: #1c1917; color: #fff; border: 0; border-radius: .5rem; padding: .7rem 1.25rem; font: inherit; cursor: pointer; }
    :focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
  `;

/**
 * ADR-0145 §6: the page of a request as HTML, with no script. Required fields are marked and not enforced by the browser: the customer may send a part of them and come back
 * for the rest. Every text that is not ours is escaped.
 */
export function renderFieldRequestPage(view: FieldRequestPageView, options: FieldRequestPageOptions): string {
  const copy = fieldRequestCopyOf(view.locale);
  const refused = [...view.required, ...view.optional].some((field) => field.problem !== null);
  const alert = options.unreadable === true ? copy.unreadable : refused ? (options.partlySaved === true ? copy.partlySaved : copy.review) : undefined;
  return `<!DOCTYPE html>
<html lang="${view.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(copy.title)}</title>
  <style>${STYLE}</style>
</head>
<body>
<main>
  ${view.productName === '' ? '' : `<p class="product">${escapeHtml(view.productName)}</p>`}
  ${view.state === 'UNAVAILABLE' ? '' : `<h1>${escapeHtml(copy.title)}</h1>`}
  ${view.ticketNumber === null ? '' : `<p class="ticket">${escapeHtml(copy.ticket(view.ticketNumber))}</p>`}
  ${alert === undefined || view.state === 'UNAVAILABLE' ? '' : `<p class="message alert" role="alert">${escapeHtml(alert)}</p>`}
  ${alert !== undefined && view.state === 'FORM' ? '' : `<p class="message" role="status">${escapeHtml(messageOf(view, copy))}</p>`}
  ${formOf(view, options, copy)}
</main>
</body>
</html>`;
}

function messageOf({ state, saved }: FieldRequestPageView, copy: FieldRequestPageCopy): string {
  switch (state) {
    case 'FORM':
      return saved ? copy.stillMissing : copy.intro;
    case 'ENOUGH':
      return saved ? copy.enoughAfterSending : copy.enough;
    case 'COMPLETE':
      return saved ? copy.completeAfterSending : copy.complete;
    case 'UNAVAILABLE':
      return copy.unavailable;
  }
}

function formOf(view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  if (view.state !== 'FORM' && view.state !== 'ENOUGH') return '';
  const draw = (fields: readonly FieldRequestPageField[], required: boolean): string => fields.map((field) => fieldOf(field, required, view, options, copy)).join('\n');
  const optional = view.optional.length === 0 ? '' : `<h2>${escapeHtml(copy.optionalTitle)}</h2>\n${draw(view.optional, false)}`;
  return `<form method="post" action="${escapeHtml(options.action)}" enctype="multipart/form-data" novalidate>
${draw(view.required, true)}
${optional}
<p><button type="submit">${escapeHtml(copy.send)}</button></p>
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
    return `<fieldset class="${css}" role="${group}"${attributes}><legend class="name">${name}</legend>${helpLine}${choicesOf(field, copy)}${problemLine}</fieldset>`;
  }
  return `<div class="${css}"><label class="name" for="${key}">${name}</label>${helpLine}${controlOf(field, state, options, copy)}${problemLine}</div>`;
}

function choicesOf({ key, definition, typed }: FieldRequestPageField, copy: FieldRequestPageCopy): string {
  const [type, options] = definition.type === 'CHECKBOX' ? ['radio', [{ value: 'true', label: copy.yes }, { value: 'false', label: copy.no }]] as const : ['checkbox', definition.options] as const;
  return options
    .map(({ value, label }) => `<label class="option"><input type="${type}" name="${FIELD_NAME_PREFIX}${key}" value="${escapeHtml(value)}"${typed.includes(value) ? ' checked' : ''}> ${escapeHtml(label)}</label>`)
    .join('');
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
