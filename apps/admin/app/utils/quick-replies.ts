import { AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX, automationCustomFieldPlaceholderOf } from '@tasuke/sdk';
import type { CannedResponse, CannedResponseAttachment, CannedResponseHistoryEntry, CannedResponseScope, CannedResponseUsage, CustomField, ProductAgent, Team } from '@tasuke/sdk';
import { fileRefusalCode, MAX_FILE_BYTES, MAX_FILES, MAX_OUTBOUND_MESSAGE_BYTES } from './attachments';
import { teamRows } from './product-config';
import type { ScreenState } from './product-config';
import { problemCode, problemField, problemReason } from './problem';
import { fillTemplateAsText, templateTooLong, unknownTemplateFields } from './template-fields';

/**
 * The quick replies of a product (ADR-0080) as their configuration pages edit them: one owner per page (the product, a team, the agent), a closed set of fields, the limits
 * of a title, a shortcut and a text, and the files of one reply. The panel checks only the shape the API takes and says it before saving; who may manage which reply, unique
 * names and the limits per owner are the API's to say, and its refusals are said on the field they name.
 */

/** ADR-0080 §4: the fields a quick reply may hold. Never the contact's address, phone or full name, the ticket's subject, a message nor the team. */
export const QUICK_REPLY_FIELDS = ['contact.firstName', 'ticket.number', 'product.name', 'agent.displayName'] as const;
export type QuickReplyField = (typeof QUICK_REPLY_FIELDS)[number];

/** ADR-0118 §2: a key a custom field may have (an ASCII letter, then letters, digits or `_`, up to 40 characters). */
const CUSTOM_FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * ADR-0118 §13: whether a field of the text is `ticket.fields.<key>` of a key a custom field may have. A quick reply is checked by the syntax only, as the API does: a key
 * no field of the ticket's product has, or a field without value, is filled with nothing when the reply is inserted.
 */
const isCustomFieldPlaceholder = (name: string): boolean => name.startsWith(AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX) && CUSTOM_FIELD_KEY.test(name.slice(AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX.length));

/** One custom field of the product in the help of the editor: how it is written, its label, and whether a reply to the customer fills it. */
export interface QuickReplyCustomFieldHelp {
  readonly token: string;
  readonly label: string;
  readonly customer: boolean;
}

/**
 * ADR-0118 §13: the custom fields of the product a quick reply may name, in catalog order: every active one but a CONTEXT one the page reports and a FILE one (ADR-0143 §11), which a note never shows.
 * A reply to the customer fills only the ones the customer sees (golden rule 1); the others are left empty there.
 */
export const quickReplyCustomFieldHelp = (fields: readonly CustomField[]): QuickReplyCustomFieldHelp[] =>
  fields
    .filter((field) => !field.archived && field.type !== 'FILE' && (field.fill !== 'CONTEXT' || field.trust === 'TOKEN'))
    .map((field) => ({ token: `{{${automationCustomFieldPlaceholderOf(field.key)}}}`, label: field.label, customer: field.fill !== 'CONTEXT' && field.visibleToCustomer }));

/** ADR-0087 A3: characters of the stored markdown, the API's limit. */
export const MAX_QUICK_REPLY_TEXT = 10_000;
export const MAX_QUICK_REPLY_TITLE = 80;
export const MAX_QUICK_REPLY_SHORTCUT = 30;
export const MAX_QUICK_REPLY_TOPICS = 20;
/** ADR-0080 §6: replies per owner, archived ones included. */
export const QUICK_REPLY_LIMITS: Readonly<Record<CannedResponseScope, number>> = { PRODUCT: 500, TEAM: 200, PERSONAL: 100 };
/** ADR-0080 §7: what one reply that goes out may carry (ADR-0049 §2), so a quick reply fits whole in one. */
export const MAX_QUICK_REPLY_FILES = MAX_FILES;
export const MAX_QUICK_REPLY_FILE_BYTES = MAX_FILE_BYTES;
export const MAX_QUICK_REPLY_BYTES = MAX_OUTBOUND_MESSAGE_BYTES;

const SHORTCUT = /^[a-z0-9-]+$/;

/** The owner of a configuration page: the product, one of its teams, or the agent. */
export type QuickReplyOwner = { readonly scope: 'PRODUCT' } | { readonly scope: 'TEAM'; readonly teamId: string } | { readonly scope: 'PERSONAL' };

export interface QuickReplyForm {
  title: string;
  shortcut: string;
  usage: CannedResponseUsage;
  topicIds: string[];
  text: string;
}
export type QuickReplyFormField = keyof QuickReplyForm;

/** What the API takes for the content of a reply, the same on create and on change. */
export interface QuickReplyValues {
  readonly title: string;
  readonly shortcut: string | null;
  readonly usage: CannedResponseUsage;
  readonly topicIds: readonly string[];
  readonly text: string;
}

/** A message of the catalog and its values: the form says it under the field. */
export interface FieldError {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}
export type QuickReplyErrors = Partial<Record<QuickReplyFormField, FieldError>>;

export const emptyQuickReplyForm = (): QuickReplyForm => ({ title: '', shortcut: '', usage: 'ANY', topicIds: [], text: '' });

/** The form of a reply the API read: a fresh copy, no shortcut as an empty box. */
export const quickReplyForm = (reply: CannedResponse): QuickReplyForm => ({ title: reply.title, shortcut: reply.shortcut ?? '', usage: reply.usage, topicIds: [...reply.topicIds], text: reply.text });

const clean = (text: string): string => text.trim().normalize('NFC');
const characters = (text: string): number => [...text].length;

/**
 * The values of the form as the API keeps them (trimmed, NFC, no shortcut as `null`), or what is wrong on each field. The text may be empty only when the reply has files;
 * a specialist team's reply is always INTERNAL_ONLY (ADR-0080 §3), so the scope forces it.
 */
export function quickReplyValues(form: QuickReplyForm, options: { readonly hasFiles: boolean; readonly forcedInternal: boolean }): { readonly ok: true; readonly values: QuickReplyValues } | { readonly ok: false; readonly errors: QuickReplyErrors } {
  const errors: QuickReplyErrors = {};
  const title = clean(form.title);
  if (title === '') errors.title = { key: 'config.quickReplies.errors.titleRequired' };
  else if (characters(title) > MAX_QUICK_REPLY_TITLE) errors.title = { key: 'config.quickReplies.errors.titleTooLong', params: { max: MAX_QUICK_REPLY_TITLE } };
  const shortcut = clean(form.shortcut);
  if (shortcut !== '' && !SHORTCUT.test(shortcut)) errors.shortcut = { key: 'config.quickReplies.errors.shortcutInvalid' };
  else if (characters(shortcut) > MAX_QUICK_REPLY_SHORTCUT) errors.shortcut = { key: 'config.quickReplies.errors.shortcutTooLong', params: { max: MAX_QUICK_REPLY_SHORTCUT } };
  if (form.topicIds.length > MAX_QUICK_REPLY_TOPICS) errors.topicIds = { key: 'config.quickReplies.errors.topicsTooMany', params: { max: MAX_QUICK_REPLY_TOPICS } };
  const text = clean(form.text);
  const unknown = unknownTemplateFields(text, QUICK_REPLY_FIELDS).filter((name) => !isCustomFieldPlaceholder(name));
  if (unknown.length > 0) errors.text = { key: 'config.quickReplies.errors.textUnknown', params: { fields: unknown.join(', ') } };
  else if (templateTooLong(text, MAX_QUICK_REPLY_TEXT)) errors.text = { key: 'config.quickReplies.errors.textTooLong', params: { max: MAX_QUICK_REPLY_TEXT } };
  else if (text === '' && !options.hasFiles) errors.text = { key: 'config.quickReplies.errors.textRequired' };
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, values: { title, shortcut: shortcut === '' ? null : shortcut, usage: options.forcedInternal ? 'INTERNAL_ONLY' : form.usage, topicIds: [...form.topicIds], text } };
}

/** The markdown with sample values, filled in one pass as the API fills it at insert time (ADR-0080 §5): each value as literal text (ADR-0087 §6). */
export const previewQuickReply = (text: string, values: Readonly<Record<QuickReplyField, string>>): string => fillTemplateAsText(text, values);

/** A refusal of the API: its code, the field of the form it names (when it is one) and the fixed reason of an invalid one. */
export interface QuickReplyRefusal {
  readonly code: string;
  readonly field?: QuickReplyFormField;
  readonly reason?: string;
}
const FORM_FIELDS: ReadonlySet<string> = new Set<QuickReplyFormField>(['title', 'shortcut', 'usage', 'topicIds', 'text']);

export function quickReplyRefusal(error: unknown): QuickReplyRefusal {
  const code = problemCode(error);
  const field = problemField(error);
  const reason = problemReason(error);
  return { code, ...(field !== undefined && FORM_FIELDS.has(field) ? { field: field as QuickReplyFormField } : {}), ...(reason === undefined ? {} : { reason }) };
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const byTitle = (a: CannedResponse, b: CannedResponse): number => a.title.localeCompare(b.title);

/** The replies a page lists: what was typed found in the title, the shortcut or the text (case and accents ignored), active ones by title, then archived ones when shown. */
export function shownQuickReplies(items: readonly CannedResponse[], filter: { readonly query: string; readonly archived: boolean }): CannedResponse[] {
  const needle = plain(filter.query.trim());
  const found = items.filter((item) => needle === '' || [item.title, item.shortcut ?? '', item.text].some((value) => plain(value).includes(needle)));
  const active = found.filter((item) => item.status === 'ACTIVE').sort(byTitle);
  return filter.archived ? [...active, ...found.filter((item) => item.status === 'ARCHIVED').sort(byTitle)] : active;
}

/** Whether the owner can keep one more reply: its archived ones count (the API's rule). Read with the archived replies listed. */
export const canAddQuickReply = (items: readonly unknown[], scope: CannedResponseScope): boolean => items.length < QUICK_REPLY_LIMITS[scope];

/** ADR-0080 §8: a personal reply is deleted directly; a product or team one only once archived. */
export const canDeleteQuickReply = (reply: Pick<CannedResponse, 'scope' | 'status'>): boolean => reply.scope === 'PERSONAL' || reply.status === 'ARCHIVED';

/** ADR-0080 §3: the replies of a specialist team are always INTERNAL_ONLY; the help desk's choose. */
export const forcedInternal = (owner: QuickReplyOwner, teams: ReadonlyArray<Pick<Team, 'id' | 'helpDesk'>>): boolean =>
  owner.scope === 'TEAM' && teams.find((team) => team.id === owner.teamId)?.helpDesk !== true;

/** The BFF route that lists the replies of one owner. */
export function managedUrl(productId: string, owner: QuickReplyOwner, includeArchived: boolean): string {
  const query = new URLSearchParams({ productId, scope: owner.scope });
  if (owner.scope === 'TEAM') query.set('teamId', owner.teamId);
  if (includeArchived) query.set('includeArchived', 'true');
  return `/api/canned-responses/managed?${query.toString()}`;
}

/** What the panel refuses before uploading a file, with the code of the API's own refusal; `undefined` when it may go. */
export function fileRefusalOf(file: { readonly size: number }, files: ReadonlyArray<Pick<CannedResponseAttachment, 'size'>>): string | undefined {
  if (files.length >= MAX_QUICK_REPLY_FILES) return 'TOO_MANY_ATTACHMENTS';
  if (file.size === 0) return 'INVALID_ATTACHMENT';
  const total = files.reduce((sum, existing) => sum + existing.size, 0);
  if (file.size > MAX_QUICK_REPLY_FILE_BYTES || total + file.size > MAX_QUICK_REPLY_BYTES) return 'ATTACHMENT_TOO_LARGE';
  return undefined;
}

/** ADR-0049 §4-§5: a file the scanner let through (not one it could not check, ADR-0193 §4) and named as a raster image is offered as a preview; the API decides whether it shows inline. */
const RASTER = /\.(png|jpe?g|gif|webp)$/i;
export const isPreviewableFile = (file: Pick<CannedResponseAttachment, 'fileName' | 'scanStatus'>): boolean =>
  file.scanStatus !== 'PENDING' && file.scanStatus !== 'INFECTED' && file.scanStatus !== 'UNSCANNABLE' && RASTER.test(file.fileName);

/** The BFF route of one of a reply's files: the panel never sees the API, its token or the store. `inline` asks for the preview of a raster image. */
export const quickReplyFileUrl = (replyId: string, fileId: string, inline = false): string =>
  `/api/canned-responses/${encodeURIComponent(replyId)}/attachments/${encodeURIComponent(fileId)}${inline ? '?disposition=inline' : ''}`;

export type QuickReplyOutcome<T extends object = object> = ({ readonly ok: true } & T) | ({ readonly ok: false } & QuickReplyRefusal);

type Api = (url: string, options: { method: string; body?: unknown }) => Promise<unknown>;
const replyUrl = (id: string): string => `/api/canned-responses/${encodeURIComponent(id)}`;

/** A call through the BFF whose refusal is an answer, never a rejection. */
async function attempt<T extends object>(call: () => Promise<T>): Promise<QuickReplyOutcome<T>> {
  try {
    return { ok: true, ...(await call()) };
  } catch (error) {
    return { ok: false, ...quickReplyRefusal(error) };
  }
}
const done = async (call: Promise<unknown>): Promise<object> => {
  await call;
  return {};
};

export const createQuickReply = (api: Api, productId: string, owner: QuickReplyOwner, values: QuickReplyValues): Promise<QuickReplyOutcome<{ readonly id: string }>> =>
  attempt(async () => {
    const created = (await api('/api/canned-responses', { method: 'POST', body: { productId, ...owner, ...values } })) as { id: string };
    return { id: created.id };
  });

export const updateQuickReply = (api: Api, id: string, values: QuickReplyValues): Promise<QuickReplyOutcome> => attempt(() => done(api(replyUrl(id), { method: 'PATCH', body: values })));
export const archiveQuickReply = (api: Api, id: string): Promise<QuickReplyOutcome> => attempt(() => done(api(`${replyUrl(id)}/archive`, { method: 'POST' })));
export const restoreQuickReply = (api: Api, id: string): Promise<QuickReplyOutcome> => attempt(() => done(api(`${replyUrl(id)}/restore`, { method: 'POST' })));
export const deleteQuickReply = (api: Api, id: string): Promise<QuickReplyOutcome> => attempt(() => done(api(replyUrl(id), { method: 'DELETE' })));

export async function uploadQuickReplyFile(api: Api, id: string, file: File): Promise<QuickReplyOutcome<{ readonly attachment: CannedResponseAttachment }>> {
  const outcome = await attempt(async () => {
    const form = new FormData();
    form.append('file', file);
    return { attachment: (await api(`${replyUrl(id)}/attachments`, { method: 'POST', body: form })) as CannedResponseAttachment };
  });
  return outcome.ok ? outcome : { ...outcome, code: fileRefusalCode(outcome.code, outcome.reason) };
}

export const removeQuickReplyFile = (api: Api, id: string, fileId: string): Promise<QuickReplyOutcome> =>
  attempt(() => done(api(`${replyUrl(id)}/attachments/${encodeURIComponent(fileId)}`, { method: 'DELETE' })));

/** One line of a reply's history: the change, who made it (`undefined` when the product's agents cannot name them) and when. Never the text. */
export interface HistoryRow {
  readonly change: CannedResponseHistoryEntry['change'];
  readonly who: string | undefined;
  readonly occurredAt: string;
}

export const historyRows = (entries: readonly CannedResponseHistoryEntry[], agents: ReadonlyArray<Pick<ProductAgent, 'id' | 'displayName'>>): HistoryRow[] =>
  entries.map((entry) => ({ change: entry.change, who: entry.actor.type === 'AGENT' ? agents.find((agent) => agent.id === entry.actor.id)?.displayName : undefined, occurredAt: entry.occurredAt }));

/**
 * The state of a page every member of the product uses (its teams' quick replies, their own): the configuration screens are closed to who does not administer the
 * product, so a member who does not is let in here once the product's directory (its teams and topics, readable by every member, ADR-0038) is read.
 */
export function memberScreenState(base: ScreenState, input: { readonly member: boolean; readonly directoryReady: boolean; readonly directoryError: string | undefined }): ScreenState {
  if (base.state !== 'forbidden' || !input.member) return base;
  if (input.directoryError !== undefined) return { state: 'error', code: input.directoryError };
  return { state: input.directoryReady ? 'ready' : 'loading' };
}

/** ADR-0080 §2: the teams whose replies the agent manages here: every team of the product for its PRODUCT_ADMIN, else the agent's own; the help desk first, then by name. */
export const teamChoices = (teams: readonly Team[], agentTeamIds: readonly string[], administers: boolean): Team[] =>
  teamRows(administers ? teams : teams.filter((team) => agentTeamIds.includes(team.id)));
