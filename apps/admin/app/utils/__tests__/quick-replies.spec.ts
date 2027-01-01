import { describe, expect, it, vi } from 'vitest';
import { parseMessageMarkdown } from '@tasuke/sdk';
import type { CannedResponse, CustomField } from '@tasuke/sdk';
import {
  MAX_QUICK_REPLY_TEXT,
  QUICK_REPLY_FIELDS,
  QUICK_REPLY_LIMITS,
  canAddQuickReply,
  canDeleteQuickReply,
  createQuickReply,
  emptyQuickReplyForm,
  fileRefusalOf,
  forcedInternal,
  historyRows,
  isPreviewableFile,
  managedUrl,
  memberScreenState,
  previewQuickReply,
  quickReplyCustomFieldHelp,
  quickReplyFileUrl,
  quickReplyForm,
  quickReplyRefusal,
  quickReplyValues,
  removeQuickReplyFile,
  shownQuickReplies,
  teamChoices,
  updateQuickReply,
  uploadQuickReplyFile,
} from '../quick-replies';

const MB = 1024 * 1024;
const reply = (overrides: Partial<CannedResponse> = {}): CannedResponse => ({
  id: 'r1',
  productId: 'p1',
  scope: 'PRODUCT',
  teamId: null,
  usage: 'ANY',
  effectiveUsage: 'ANY',
  title: 'Reembolso',
  shortcut: 'reembolso',
  topicIds: [],
  text: 'Hola {{contact.firstName}}',
  status: 'ACTIVE',
  attachmentCount: 0,
  attachments: [],
  createdAt: '2026-10-22T12:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
  ...overrides,
});
const refusal = (code: string, members: Record<string, string> = {}) => Object.assign(new Error(code), { data: { data: { code, ...members } } });

describe('the fields of a quick reply (ADR-0080 §4)', () => {
  it('offers exactly the four fields the API takes, never an address, the subject or the team', () => {
    expect([...QUICK_REPLY_FIELDS]).toEqual(['contact.firstName', 'ticket.number', 'product.name', 'agent.displayName']);
  });

  it('previews the text with sample values in one pass', () => {
    const values = { 'contact.firstName': 'Ana', 'ticket.number': 'ACM-1042', 'product.name': 'Acme', 'agent.displayName': 'Ada' };
    expect(previewQuickReply('Hola {{ contact.firstName }}, soy {{agent.displayName}} ({{ticket.number}}, {{product.name}})', values)).toBe('Hola Ana, soy Ada (ACM-1042, Acme)');
  });

  it('puts each sample value in the markdown as literal text, never as formatting or a link (ADR-0087 §6)', () => {
    const values = { 'contact.firstName': '**Ana** [x](https://e.com)', 'ticket.number': 'ACM-1042', 'product.name': 'Acme', 'agent.displayName': 'Ada' };
    const preview = previewQuickReply('Hola **{{contact.firstName}}**', values);
    expect(preview).toBe('Hola **\\*\\*Ana\\*\\* \\[x\\](https://e.com)**');
    const parsed = parseMessageMarkdown(preview);
    expect(parsed.ok && parsed.document.blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: 'Hola ' }, { type: 'strong', children: [{ type: 'text', value: '**Ana** [x](https://e.com)' }] }] }]);
  });

  it('keeps up to 10,000 characters of markdown, the limit of the API (ADR-0087 A3)', () => {
    expect(MAX_QUICK_REPLY_TEXT).toBe(10_000);
    expect(quickReplyValues({ ...emptyQuickReplyForm(), title: 'T', text: 'x'.repeat(10_000) }, { hasFiles: false, forcedInternal: false }).ok).toBe(true);
  });
});

describe('the form of a quick reply', () => {
  it('starts empty for a new reply and copies a reply the API read', () => {
    expect(emptyQuickReplyForm()).toEqual({ title: '', shortcut: '', usage: 'ANY', topicIds: [], text: '' });
    expect(quickReplyForm(reply({ shortcut: null, topicIds: ['t1'] }))).toEqual({ title: 'Reembolso', shortcut: '', usage: 'ANY', topicIds: ['t1'], text: 'Hola {{contact.firstName}}' });
  });

  it('sends the values trimmed and in NFC, no shortcut as null, and INTERNAL_ONLY when the scope forces it', () => {
    const form = { title: '  Reembolso ', shortcut: ' ', usage: 'ANY' as const, topicIds: ['t1'], text: ' Hola ' };
    expect(quickReplyValues(form, { hasFiles: false, forcedInternal: false })).toEqual({ ok: true, values: { title: 'Reembolso', shortcut: null, usage: 'ANY', topicIds: ['t1'], text: 'Hola' } });
    expect(quickReplyValues(form, { hasFiles: false, forcedInternal: true })).toMatchObject({ ok: true, values: { usage: 'INTERNAL_ONLY' } });
  });

  it.each([
    ['no title', { title: ' ' }, 'title', 'config.quickReplies.errors.titleRequired'],
    ['a title over 80 characters', { title: 'é'.repeat(81) }, 'title', 'config.quickReplies.errors.titleTooLong'],
    ['a shortcut with capitals or spaces', { shortcut: 'Re embolso' }, 'shortcut', 'config.quickReplies.errors.shortcutInvalid'],
    ['a shortcut over 30 characters', { shortcut: 'a'.repeat(31) }, 'shortcut', 'config.quickReplies.errors.shortcutTooLong'],
    ['a field outside the closed set', { text: 'Hola {{contact.email}}' }, 'text', 'config.quickReplies.errors.textUnknown'],
    ['a text over 10,000 characters', { text: 'x'.repeat(10_001) }, 'text', 'config.quickReplies.errors.textTooLong'],
    ['no text and no files', { text: '  ' }, 'text', 'config.quickReplies.errors.textRequired'],
    ['more than 20 topics', { topicIds: Array.from({ length: 21 }, (_, index) => `t${index}`) }, 'topicIds', 'config.quickReplies.errors.topicsTooMany'],
  ])('says what is wrong with %s, on its field', (_label, change, field, key) => {
    const outcome = quickReplyValues({ ...emptyQuickReplyForm(), title: 'Título', text: 'Hola', ...change }, { hasFiles: false, forcedInternal: false });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.errors[field as keyof typeof outcome.errors]?.key).toBe(key);
  });

  it('takes an empty text when the reply has files', () => {
    expect(quickReplyValues({ ...emptyQuickReplyForm(), title: 'Solo archivo' }, { hasFiles: true, forcedInternal: false }).ok).toBe(true);
  });

  it('names the unknown fields in the error', () => {
    const outcome = quickReplyValues({ ...emptyQuickReplyForm(), title: 'T', text: '{{ticket.subject}} {{team.name}}' }, { hasFiles: false, forcedInternal: false });
    expect(outcome.ok ? undefined : outcome.errors.text?.params).toEqual({ fields: 'ticket.subject, team.name' });
  });
});

describe('what the API refuses, said on the field it names', () => {
  it.each([
    [refusal('INVALID_CANNED_RESPONSE', { field: 'text', reason: 'UNKNOWN_FIELD' }), { code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'UNKNOWN_FIELD' }],
    [refusal('INVALID_CANNED_RESPONSE', { field: 'teamId', reason: 'INVALID' }), { code: 'INVALID_CANNED_RESPONSE', reason: 'INVALID' }],
    [refusal('CANNED_RESPONSE_NAME_TAKEN', { field: 'shortcut' }), { code: 'CANNED_RESPONSE_NAME_TAKEN', field: 'shortcut' }],
    [refusal('CANNED_RESPONSE_LIMIT_REACHED'), { code: 'CANNED_RESPONSE_LIMIT_REACHED' }],
    [new Error('offline'), { code: 'UNKNOWN' }],
  ])('reads %s', (error, expected) => {
    expect(quickReplyRefusal(error)).toEqual(expected);
  });
});

describe('the list of a configuration page', () => {
  const items = [reply({ id: 'a', title: 'Zapato' }), reply({ id: 'b', title: 'Árbol', status: 'ARCHIVED' }), reply({ id: 'c', title: 'casa', shortcut: null, text: 'Reembolsó el pedido' })];

  it('shows the active replies by title, and the archived ones after them only when asked', () => {
    expect(shownQuickReplies(items, { query: '', archived: false }).map((item) => item.id)).toEqual(['c', 'a']);
    expect(shownQuickReplies(items, { query: '', archived: true }).map((item) => item.id)).toEqual(['c', 'a', 'b']);
  });

  it('finds by title, shortcut and text, ignoring case and accents', () => {
    expect(shownQuickReplies(items, { query: 'REEMBOLSO', archived: false }).map((item) => item.id)).toEqual(['c', 'a']);
    expect(shownQuickReplies(items, { query: 'arbol', archived: true }).map((item) => item.id)).toEqual(['b']);
  });

  it('counts the archived replies against the limit of the scope, as the API does', () => {
    expect(QUICK_REPLY_LIMITS).toEqual({ PRODUCT: 500, TEAM: 200, PERSONAL: 100 });
    expect(canAddQuickReply(Array.from({ length: 100 }, () => reply()), 'PERSONAL')).toBe(false);
    expect(canAddQuickReply(Array.from({ length: 100 }, () => reply()), 'TEAM')).toBe(true);
  });

  it('deletes a personal reply directly and a product or team reply only once archived (ADR-0080 §8)', () => {
    expect(canDeleteQuickReply(reply({ scope: 'PERSONAL' }))).toBe(true);
    expect(canDeleteQuickReply(reply({ scope: 'TEAM' }))).toBe(false);
    expect(canDeleteQuickReply(reply({ scope: 'PRODUCT', status: 'ARCHIVED' }))).toBe(true);
  });

  it('forces INTERNAL_ONLY on the replies of a specialist team, never on the help desk\'s (ADR-0080 §3)', () => {
    expect(forcedInternal({ scope: 'TEAM', teamId: 'tech' }, [{ id: 'tech', helpDesk: false }])).toBe(true);
    expect(forcedInternal({ scope: 'TEAM', teamId: 'desk' }, [{ id: 'desk', helpDesk: true }])).toBe(false);
    expect(forcedInternal({ scope: 'PRODUCT' }, [])).toBe(false);
  });

  it('asks the BFF for one owner, archived ones included only when shown', () => {
    expect(managedUrl('p 1', { scope: 'TEAM', teamId: 't1' }, true)).toBe('/api/canned-responses/managed?productId=p+1&scope=TEAM&teamId=t1&includeArchived=true');
    expect(managedUrl('p1', { scope: 'PERSONAL' }, false)).toBe('/api/canned-responses/managed?productId=p1&scope=PERSONAL');
  });
});

describe('the files of a quick reply (ADR-0080 §7)', () => {
  const file = (size: number) => ({ id: 'f', fileName: 'a.pdf', size, scanStatus: 'CLEAN' as const });

  it('refuses before uploading what the API would refuse: 10 files, 10 MB each, 18 MB together, no empty file', () => {
    expect(fileRefusalOf({ size: 1 }, Array.from({ length: 10 }, () => file(1)))).toBe('TOO_MANY_ATTACHMENTS');
    expect(fileRefusalOf({ size: 0 }, [])).toBe('INVALID_ATTACHMENT');
    expect(fileRefusalOf({ size: 10 * MB + 1 }, [])).toBe('ATTACHMENT_TOO_LARGE');
    expect(fileRefusalOf({ size: 9 * MB }, [file(9 * MB), file(1)])).toBe('ATTACHMENT_TOO_LARGE');
    expect(fileRefusalOf({ size: MB }, [file(MB)])).toBeUndefined();
  });

  it('previews only a raster image the scanner let through, by its name; the API still decides', () => {
    expect(isPreviewableFile({ fileName: 'Captura.PNG', scanStatus: 'CLEAN' })).toBe(true);
    expect(isPreviewableFile({ fileName: 'foto.jpeg', scanStatus: 'NOT_SCANNED' })).toBe(true);
    expect(isPreviewableFile({ fileName: 'foto.jpeg', scanStatus: 'PENDING' })).toBe(false);
    expect(isPreviewableFile({ fileName: 'foto.jpeg', scanStatus: 'UNSCANNABLE' })).toBe(false);
    expect(isPreviewableFile({ fileName: 'cotizacion.pdf', scanStatus: 'CLEAN' })).toBe(false);
  });

  it('downloads and previews through the BFF only', () => {
    expect(quickReplyFileUrl('r/1', 'f 1')).toBe('/api/canned-responses/r%2F1/attachments/f%201');
    expect(quickReplyFileUrl('r1', 'f1', true)).toBe('/api/canned-responses/r1/attachments/f1?disposition=inline');
  });
});

describe('the calls of a configuration page', () => {
  it('creates a reply of its owner and answers its id', async () => {
    const api = vi.fn(() => Promise.resolve({ id: 'r9' }));
    const values = { title: 'T', shortcut: null, usage: 'ANY' as const, topicIds: [], text: 'x' };
    expect(await createQuickReply(api, 'p1', { scope: 'TEAM', teamId: 't1' }, values)).toEqual({ ok: true, id: 'r9' });
    expect(api).toHaveBeenCalledWith('/api/canned-responses', { method: 'POST', body: { productId: 'p1', scope: 'TEAM', teamId: 't1', ...values } });
  });

  it('answers a refusal with its code and field, never a rejection', async () => {
    const api = vi.fn(() => Promise.reject(refusal('CANNED_RESPONSE_NAME_TAKEN', { field: 'title' })));
    expect(await updateQuickReply(api, 'r1', { title: 'T', shortcut: null, usage: 'ANY', topicIds: [], text: 'x' })).toEqual({ ok: false, code: 'CANNED_RESPONSE_NAME_TAKEN', field: 'title' });
    expect(api).toHaveBeenCalledWith('/api/canned-responses/r1', { method: 'PATCH', body: { title: 'T', shortcut: null, usage: 'ANY', topicIds: [], text: 'x' } });
  });

  it('uploads one file as a form and removes one by its id', async () => {
    const uploaded = { id: 'f1', fileName: 'a.pdf', size: 3, scanStatus: 'PENDING' };
    const api = vi.fn((_url: string, options: { method: string; body?: unknown }) => Promise.resolve(options.method === 'POST' ? uploaded : undefined));
    const outcome = await uploadQuickReplyFile(api, 'r1', new File(['abc'], 'a.pdf'));
    expect(outcome).toEqual({ ok: true, attachment: uploaded });
    const [url, options] = api.mock.calls[0] as [string, { method: string; body: FormData }];
    expect(url).toBe('/api/canned-responses/r1/attachments');
    expect((options.body.get('file') as File).name).toBe('a.pdf');
    expect(await removeQuickReplyFile(api, 'r1', 'f1')).toEqual({ ok: true });
    expect(api).toHaveBeenLastCalledWith('/api/canned-responses/r1/attachments/f1', { method: 'DELETE' });
  });

  it('tells a file refused for its macros apart from one of a type nobody takes (ADR-0180)', async () => {
    const refusing = (reason?: string) => vi.fn().mockRejectedValue({ data: { data: { code: 'ATTACHMENT_TYPE_NOT_ALLOWED', ...(reason === undefined ? {} : { field: 'file', reason }) } } });
    expect(await uploadQuickReplyFile(refusing('MACROS'), 'r1', new File(['xls'], 'a.xls'))).toMatchObject({ ok: false, code: 'ATTACHMENT_WITH_MACROS' });
    expect(await uploadQuickReplyFile(refusing(), 'r1', new File(['MZ'], 'a.pdf'))).toMatchObject({ ok: false, code: 'ATTACHMENT_TYPE_NOT_ALLOWED' });
  });
});

describe('the history of a product or team reply (ADR-0080 §10)', () => {
  it('names who made each change from the product\'s agents, and nobody for an actor it does not know', () => {
    const entries = [
      { change: 'UPDATED' as const, actor: { type: 'AGENT' as const, id: 'a1' }, occurredAt: '2026-10-22T13:00:00.000Z' },
      { change: 'CREATED' as const, actor: { type: 'AGENT' as const, id: 'gone' }, occurredAt: '2026-10-22T12:00:00.000Z' },
      { change: 'ARCHIVED' as const, actor: { type: 'SYSTEM' as const, id: 'system' }, occurredAt: '2026-10-22T11:00:00.000Z' },
    ];
    expect(historyRows(entries, [{ id: 'a1', displayName: 'Ada' }])).toEqual([
      { change: 'UPDATED', who: 'Ada', occurredAt: '2026-10-22T13:00:00.000Z' },
      { change: 'CREATED', who: undefined, occurredAt: '2026-10-22T12:00:00.000Z' },
      { change: 'ARCHIVED', who: undefined, occurredAt: '2026-10-22T11:00:00.000Z' },
    ]);
  });
});

describe('the pages every member of the product uses (team and personal quick replies)', () => {
  it('opens to a member who does not administer the product once the product\'s directory is read', () => {
    expect(memberScreenState({ state: 'forbidden' }, { member: true, directoryReady: false, directoryError: undefined })).toEqual({ state: 'loading' });
    expect(memberScreenState({ state: 'forbidden' }, { member: true, directoryReady: true, directoryError: undefined })).toEqual({ state: 'ready' });
    expect(memberScreenState({ state: 'forbidden' }, { member: true, directoryReady: false, directoryError: 'API_UNREACHABLE' })).toEqual({ state: 'error', code: 'API_UNREACHABLE' });
  });

  it('stays closed to who has no role in the product, and as it is for its administrator', () => {
    expect(memberScreenState({ state: 'forbidden' }, { member: false, directoryReady: true, directoryError: undefined })).toEqual({ state: 'forbidden' });
    expect(memberScreenState({ state: 'ready' }, { member: true, directoryReady: true, directoryError: undefined })).toEqual({ state: 'ready' });
    expect(memberScreenState({ state: 'error', code: 'API_UNREACHABLE' }, { member: true, directoryReady: false, directoryError: undefined })).toEqual({ state: 'error', code: 'API_UNREACHABLE' });
    expect(memberScreenState({ state: 'noProduct' }, { member: false, directoryReady: false, directoryError: undefined })).toEqual({ state: 'noProduct' });
  });

  it('offers the agent their own teams of the product, and every team to its administrator, the help desk first', () => {
    const team = (id: string, name: string, level: number) => ({ id, name, level, helpDesk: level === 1, memberIds: [], productId: 'p1' });
    const teams = [team('t3', 'Tecnología', 2), team('t1', 'Mesa de ayuda', 1), team('t2', 'Onboarding', 2)];
    expect(teamChoices(teams, ['t2', 'other-product'], false).map((choice) => choice.id)).toEqual(['t2']);
    expect(teamChoices(teams, [], true).map((choice) => choice.id)).toEqual(['t1', 't2', 't3']);
    expect(teamChoices(teams, [], false)).toEqual([]);
  });
});

describe('the custom field placeholders of a quick reply (ADR-0118 §13)', () => {
  const values = (text: string) => quickReplyValues({ ...emptyQuickReplyForm(), title: 'T', text }, { hasFiles: false, forcedInternal: false });

  it('takes `{{ticket.fields.<key>}}` of any key a field may have, and says a malformed key is not a field', () => {
    expect(values('Obra {{ ticket.fields.project }} de {{contact.firstName}}')).toMatchObject({ ok: true, values: { text: 'Obra {{ ticket.fields.project }} de {{contact.firstName}}' } });
    expect(values('Obra {{ticket.fields.1st}}')).toEqual({ ok: false, errors: { text: { key: 'config.quickReplies.errors.textUnknown', params: { fields: 'ticket.fields.1st' } } } });
  });

  const field = (overrides: Partial<CustomField>): CustomField => ({
    id: 'f', key: 'k', label: 'L', type: 'TEXT', fill: 'MANUAL', trust: null, source: null, archived: false, visibleToCustomer: false, sharedWithIntegrations: false,
    help: null, condition: null, defaultRule: 'OPTIONAL', options: [], ...overrides,
  } as CustomField);

  it('lists the active fields a note may show, in catalog order, and says which ones a reply to the customer fills', () => {
    const fields = [
      field({ id: 'f1', key: 'plan', label: 'Plan', visibleToCustomer: true }),
      field({ id: 'f2', key: 'project', label: 'Obra' }),
      field({ id: 'f3', key: 'appVersion', label: 'Versión', fill: 'CONTEXT', trust: 'PAGE' }),
      field({ id: 'f4', key: 'account', label: 'Cuenta', fill: 'CONTEXT', trust: 'TOKEN' }),
      field({ id: 'f5', key: 'old', label: 'Viejo', archived: true, visibleToCustomer: true }),
    ];
    expect(quickReplyCustomFieldHelp(fields)).toEqual([
      { token: '{{ticket.fields.plan}}', label: 'Plan', customer: true },
      { token: '{{ticket.fields.project}}', label: 'Obra', customer: false },
      { token: '{{ticket.fields.account}}', label: 'Cuenta', customer: false },
    ]);
  });

  it('never offers a FILE field as a placeholder of a reply (ADR-0143 §11)', () => {
    expect(quickReplyCustomFieldHelp([field({ id: 'f1', key: 'plan', label: 'Plan' }), field({ id: 'f2', key: 'shots', label: 'Capturas', type: 'FILE', visibleToCustomer: true })]).map((help) => help.token)).toEqual(['{{ticket.fields.plan}}']);
  });
});
