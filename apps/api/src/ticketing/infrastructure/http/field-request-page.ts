import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { publicPageMoment } from '../../../shared/infrastructure/http/public-page-moment.js';
import { renderConfirmation, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { FieldAnswerProblem } from '../../application/field-request-answers.js';
import type { FieldRequestPageField, FieldRequestPageReceivedField, FieldRequestPageView } from '../../application/get-field-request-page.js';
import { attachmentCategoryOf } from '../../domain/attachment-category.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import type { CustomFieldDefinition } from '../../domain/ticket-custom-fields.js';
import { FILL_PREFIX, REPLACE_PREFIX } from './field-request.http.js';
import { fieldRequestCopyOf, problemTextOf } from './field-request-page.copy.js';
import type { FieldRequestPageCopy } from './field-request-page.copy.js';
import { FIELD_REQUEST_SCRIPT } from './field-request-page.script.js';
import type { FieldRequestScriptSettings } from './field-request-page.script.js';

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

/** One control of the form: which field it is for, and how it is named, told and drawn. */
interface Control {
  /** Of the control itself, or of its first option: where the list of what to correct leads. The texts tied to it take theirs from it. */
  readonly id: string;
  readonly name: string;
  /** HTML already escaped. */
  readonly label: string;
  readonly help: string;
  readonly required: boolean;
  /** How many files it takes, for a file field. */
  readonly files: number;
  /** What an option that is no answer says; absent where there is none to offer. */
  readonly blank: string | undefined;
}

/**
 * ADR-0145 §6, ADR-0163 §8, §9: the page of a request as HTML. It works whole with no script; where files may be sent, one helps with them. Required fields are said and not enforced by the browser: the customer may send a part of them and
 * come back for the rest. Of what the ticket already has, it says only that it is there. Every text that is not ours is escaped.
 */
export function renderFieldRequestPage(view: FieldRequestPageView, options: FieldRequestPageOptions): string {
  const copy = fieldRequestCopyOf(view.locale);
  const title = view.state === 'COMPLETE' ? copy.completeTitle : view.state === 'UNAVAILABLE' ? copy.unavailableTitle : view.appearance.texts[view.locale].formTitle;
  const ticket = view.ticketNumber === null ? '' : `<p class="ticket">${escapeHtml(copy.ticket(view.ticketNumber))}</p>`;
  const form = formOf(view, options, copy);
  // What could not be read is asked for again only where something can be sent.
  const alert = view.state === 'UNAVAILABLE' ? '' : alertOf(view, { ...options, unreadable: options.unreadable === true && form !== '' }, copy);
  const top =
    view.state === 'COMPLETE' && alert === ''
      ? renderConfirmation(title, `${ticket}<p>${escapeHtml(view.saved ? copy.completeAfterSending : copy.complete)} ${escapeHtml(copy.closeNow)}</p>`)
      : `<h1>${escapeHtml(title)}</h1>
  ${ticket}
  ${alert}${messagesOf(view, alert !== '', copy)}`;
  return renderPublicPage({ locale: view.locale, title, productName: view.productName, appearance: view.appearance }, `${top}\n  ${form}`);
}

/** What a refused answer has no control left for, as the field has it: it is only told. */
const WITHOUT_CONTROL: ReadonlySet<FieldAnswerProblem | null> = new Set(['CHANGED', 'FILES_FULL']);

/** The control the problem of a field with a value is about; `undefined` when the page no longer offers it. */
function refusedControlOf({ key, problem, replaceable, replacing, room }: FieldRequestPageReceivedField): string | undefined {
  if (problem === null || WITHOUT_CONTROL.has(problem)) return undefined;
  return replacing && replaceable ? `${REPLACE_PREFIX}${key}` : room > 0 ? key : undefined;
}

/** What has to be corrected, with a link to each field, and what was refused and cannot be. The page starts on it (`autofocus`): a screen reader says it, and the keyboard goes on from there. */
function alertOf(view: FieldRequestPageView, { unreadable, partlySaved }: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const refused = unreadable === true ? [] : [...[...view.required, ...view.optional].map((field) => ({ field, control: field.key })), ...view.received.map((field) => ({ field, control: refusedControlOf(field) }))].filter(({ field }) => field.problem !== null);
  if (unreadable !== true && refused.length === 0) return '';
  const toCorrect = refused.some(({ control }) => control !== undefined);
  const said = unreadable === true ? copy.unreadable : toCorrect ? (partlySaved === true ? copy.partlySaved : copy.review) : partlySaved === true ? copy.restSaved : copy.notSaved;
  const items = refused.map(({ field: { definition, problem }, control }) =>
    control === undefined
      ? `<li><strong>${escapeHtml(definition.label)}</strong><br>${escapeHtml(problemTextOf(view.locale, definition.type, problem as FieldAnswerProblem))}</li>`
      : `<li><a href="#${control}">${escapeHtml(definition.label)}</a></li>`,
  );
  // `data-unread` tells the script that nothing arrived, so the form the customer has is worth more than this one.
  return `<div class="message alert" role="alert" tabindex="-1" autofocus${unreadable === true ? ' data-unread' : ''}><p>${escapeHtml(said)}</p>${items.length === 0 ? '' : `<ul>${items.join('')}</ul>`}</div>`;
}

const DONE_ICON = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const untilOf = (view: FieldRequestPageView, copy: FieldRequestPageCopy): string => (view.expiresAt === null ? '' : copy.until(publicPageMoment(view.expiresAt, view.locale, view.appearance.timeZone)));

/** One message at a time, and until when the link serves while there is something to complete (ADR-0163 §8). A thanks looks like one, not like the intro. */
function messagesOf(view: FieldRequestPageView, alerted: boolean, copy: FieldRequestPageCopy): string {
  if (view.state === 'UNAVAILABLE') return `<p class="message">${escapeHtml(copy.unavailable)}</p>`;
  if (view.state === 'COMPLETE') return ''; // the deadline goes with what may still be changed
  const until = untilOf(view, copy);
  if (view.state === 'ENOUGH') {
    return `<div class="message done" role="status">${DONE_ICON}<p>${escapeHtml(view.saved ? copy.enoughAfterSending : copy.enough)}</p></div><p class="help">${escapeHtml(until)}</p>`;
  }
  if (alerted) return `<p class="help">${escapeHtml(until)}</p>`;
  if (view.saved) return `<p class="message" role="status">${escapeHtml(sentencesOf(copy.stillMissing, until))}</p>`;
  const inParts = view.required.length + view.optional.length > 1 ? copy.inParts : '';
  return `<p class="intro">${escapeHtml(view.appearance.texts[view.locale].formIntro)}</p><p class="message">${escapeHtml(sentencesOf(inParts, until))}</p>`;
}

const sentencesOf = (...sentences: readonly string[]): string => sentences.filter((sentence) => sentence !== '').join(' ');

function formOf(view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const offered = view.received.filter(({ replaceable, room }) => replaceable || room > 0);
  const empty = [...view.required, ...view.optional];
  if (view.state === 'UNAVAILABLE' || (empty.length === 0 && offered.length === 0)) return '';
  const draw = (fields: readonly FieldRequestPageField[], required: boolean): string => fields.map((field) => fieldOf(field, fillControlOf(field, required, options, copy), view, options, copy)).join('\n');
  const parts = [
    view.required.length === 0 ? '' : `<h2>${escapeHtml(copy.requiredTitle)}</h2>\n${draw(view.required, true)}`,
    view.optional.length === 0 ? '' : `<h2>${escapeHtml(copy.optionalTitle)}</h2>\n${draw(view.optional, false)}`,
    offered.length === 0 ? '' : receivedOf(offered, view, options, copy),
  ].filter((part) => part !== '');
  const takesFiles = [...empty, ...offered].some(({ definition }) => definition.type === 'FILE');
  return `<form method="post" action="${escapeHtml(options.action)}" enctype="multipart/form-data" novalidate>
${parts.join('\n')}
${takesFiles ? `<p class="help" id="send-help">${escapeHtml(copy.filesTakeTime)}</p>` : ''}
<p><button type="submit"${takesFiles ? ' aria-describedby="send-help"' : ''}>${escapeHtml(copy.send)}</button></p>
</form>${takesFiles ? `\n${scriptOf(options, copy)}` : ''}`;
}

function scriptOf({ maxFileBytes }: FieldRequestPageOptions, { script }: FieldRequestPageCopy): string {
  const settings: FieldRequestScriptSettings = { maxFileBytes, ...script, tooLarge: script.tooLarge(Math.floor(maxFileBytes / MEGABYTE)) };
  return `<script data-settings="${escapeHtml(JSON.stringify(settings))}">${FIELD_REQUEST_SCRIPT}</script>`;
}

/** ADR-0163 §8: what the ticket already has and may still change, and until when, unless the page said it before. Replacing is a disclosure of HTML: it works with no script. */
function receivedOf(fields: readonly FieldRequestPageReceivedField[], view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const [replaces, adds] = [fields.some((field) => field.replaceable), fields.some((field) => field.room > 0)];
  const may = copy.mayStill[replaces && adds ? 'BOTH' : replaces ? 'REPLACE' : 'ADD'];
  const rows = fields.map((field) => {
    const { key, definition, replaceable, room } = field;
    const refused = refusedControlOf(field);
    const quiet = { ...field, problem: null, typed: [] };
    const replaceId = `${REPLACE_PREFIX}${key}`;
    const add = room === 0 ? '' : fieldOf(refused === key ? field : quiet, addControlOf(field, replaceable, options, copy), view, options, copy);
    const replace = !replaceable
      ? ''
      : `<details${refused === replaceId ? ' open' : ''}><summary>${escapeHtml(copy.replace)}${unseen(`: ${definition.label}`)}</summary>${fieldOf(refused === replaceId ? field : quiet, replaceControlOf(field, options, copy), view, options, copy)}</details>`;
    const received = replaceable ? `<p class="got">${DONE_ICON}${escapeHtml(copy.received)}</p>` : '';
    return `<div class="received"><h3 class="name">${escapeHtml(definition.label)}</h3>${received}${add}${replace}</div>`;
  });
  return `<h2>${escapeHtml(copy.receivedTitle)}</h2>\n<p class="help">${escapeHtml(sentencesOf(may, view.state === 'COMPLETE' ? untilOf(view, copy) : ''))}</p>\n${rows.join('\n')}`;
}

/** Text only a screen reader says. */
const unseen = (text: string): string => `<span class="unseen">${escapeHtml(text)}</span>`;

function fillControlOf({ key, definition }: FieldRequestPageField, required: boolean, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): Control {
  // The title over them says these are required; to a screen reader each control says it, but for a group of boxes and a file picker, which cannot.
  const unsaid = required && (definition.type === 'MULTI_SELECT' || definition.type === 'FILE');
  const files = definition.maxFiles ?? 1;
  return {
    id: key,
    name: `${FILL_PREFIX}${key}`,
    label: `${escapeHtml(definition.label)}${unsaid ? unseen(` (${copy.required})`) : ''}`,
    help: sentencesOf(definition.help ?? '', definition.type === 'FILE' ? sentencesOf(copy.files(files, megabytesOf(options)), typesOf(definition, copy)) : ''),
    required,
    files,
    blank: required ? undefined : copy.unanswered,
  };
}

const addControlOf = ({ key, definition, room }: FieldRequestPageReceivedField, replaceable: boolean, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): Control => ({
  id: key,
  name: `${FILL_PREFIX}${key}`,
  label: `${escapeHtml(copy.addFiles)}${unseen(`: ${definition.label}`)}`,
  help: sentencesOf(replaceable ? '' : (definition.help ?? ''), copy.moreFiles(room, megabytesOf(options)), typesOf(definition, copy)),
  required: false,
  files: room,
  blank: undefined,
});

function replaceControlOf({ key, definition }: FieldRequestPageReceivedField, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): Control {
  const files = definition.maxFiles ?? 1;
  const ofFiles = definition.type === 'FILE';
  return {
    id: `${REPLACE_PREFIX}${key}`,
    name: `${REPLACE_PREFIX}${key}`,
    label: `${escapeHtml(ofFiles ? copy.newFiles : copy.newAnswer)}${unseen(`: ${definition.label}`)}`,
    help: ofFiles ? sentencesOf(definition.help ?? '', copy.replacesAllFiles, copy.files(files, megabytesOf(options)), typesOf(definition, copy)) : sentencesOf(definition.help ?? '', copy.blankChangesNothing),
    required: false,
    files,
    blank: copy.unchanged,
  };
}

/** A field with its name, its help, its control and what is wrong with it, tied together for a screen reader. */
function fieldOf(field: FieldRequestPageField, control: Control, view: FieldRequestPageView, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const { definition, problem } = field;
  const { id, label, help, required } = control;
  const describedBy = [help === '' ? '' : `${id}-help`, problem === null ? '' : `${id}-problem`].filter((of) => of !== '').join(' ');
  const state = `${required ? ' aria-required="true"' : ''}${problem === null ? '' : ' aria-invalid="true"'}${describedBy === '' ? '' : ` aria-describedby="${describedBy}"`}`;
  const helpLine = help === '' ? '' : `<p class="help" id="${id}-help">${escapeHtml(help)}</p>`;
  const problemLine = problem === null ? '' : `<p class="problem" id="${id}-problem">${escapeHtml(problemTextOf(view.locale, definition.type, problem))}</p>`;
  const css = `field${problem === null ? '' : ' invalid'}`;
  if (definition.type === 'CHECKBOX' || definition.type === 'MULTI_SELECT') {
    const group = definition.type === 'CHECKBOX' ? 'radiogroup' : 'group';
    const attributes = group === 'radiogroup' ? state : state.replace(' aria-required="true"', '').replace(' aria-invalid="true"', ''); // neither is defined for a plain group
    return `<fieldset class="${css}" role="${group}"${attributes}><legend class="name">${label}</legend>${helpLine}${choicesOf(field, control, copy)}${problemLine}</fieldset>`;
  }
  return `<div class="${css}"><label class="name" for="${id}">${label}</label>${helpLine}${controlOf(field, control, state, options, copy)}${problemLine}</div>`;
}

/** The first one has the id of the field, where the list of what to correct leads. */
function choicesOf({ definition, typed }: FieldRequestPageField, { id, name, blank }: Control, copy: FieldRequestPageCopy): string {
  const draw = (type: 'radio' | 'checkbox', options: readonly { readonly value: string; readonly label: string }[], chosen: (value: string) => boolean): string =>
    options
      .map(({ value, label }, index) => `<label class="option"><input type="${type}" name="${name}" value="${escapeHtml(value)}"${chosen(value) ? ' checked' : ''}${index === 0 ? ` id="${id}"` : ''}> <span>${escapeHtml(label)}</span></label>`)
      .join('');
  if (definition.type !== 'CHECKBOX') return draw('checkbox', definition.options, (value) => typed.includes(value));
  const answers = [{ value: 'true', label: copy.yes }, { value: 'false', label: copy.no }];
  if (blank === undefined) return draw('radio', answers, (value) => typed.includes(value));
  // A radio that was chosen cannot be taken back: one that is not required needs a way out, and a blank answer is none.
  const answered = answers.some(({ value }) => typed.includes(value));
  return draw('radio', [...answers, { value: '', label: blank }], (value) => (value === '' ? !answered : typed.includes(value)));
}

function controlOf({ definition, typed }: FieldRequestPageField, { id, name: inputName, files }: Control, state: string, options: FieldRequestPageOptions, copy: FieldRequestPageCopy): string {
  const name = `id="${id}" name="${inputName}"`;
  const value = escapeHtml(typed[0] ?? '');
  switch (definition.type) {
    case 'FILE':
      return `<input type="file" ${name}${files > 1 ? ' multiple' : ''} accept="${extensionsOf(definition.accepts ?? [], options.allowedTypes)}"${state}>`;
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

const megabytesOf = ({ maxFileBytes }: FieldRequestPageOptions): number => Math.floor(maxFileBytes / MEGABYTE);

const typesOf = ({ accepts = [] }: CustomFieldDefinition, copy: FieldRequestPageCopy): string => (accepts.length === 0 ? '' : copy.fileTypes(accepts.map((category) => copy.categories[category]).join(', ')));

/** What the file picker offers: the types the installation takes, of the categories of the field. Only a help: what decides is the content of the file. */
function extensionsOf(accepts: readonly string[], allowedTypes: readonly AttachmentType[]): string {
  return allowedTypes
    .filter((type) => accepts.length === 0 || accepts.includes(attachmentCategoryOf(type)))
    .flatMap((type) => (type === AttachmentType.JPEG ? ['.jpg', '.jpeg'] : type === AttachmentType.TIFF ? ['.tif', '.tiff'] : [`.${type}`]))
    .join(',');
}
