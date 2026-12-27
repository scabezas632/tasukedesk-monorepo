import { TagColor } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { dependencyParams, grantRoleBody, internalRequestReplyBody, internalRequestSettingsBody, openInternalRequestBody, publishWorkflowBody, timeInStatusReportBody } from '../schemas';
import { addTagBody, addTopicBody, companyTagsBody, tagColorBody, ticketSearchBody, ticketTagsBody, assigneeBody, commonReplyBody, signatureFileParams, escalateBody, escalationQueueQuery, escalationRedirectBody, escalationStateCountsQuery, myEscalationStateCountsQuery, companyBody, companySuggestionParams, companySuggestionsQuery, myEscalationsQuery, nameBody, noteBody, organizationWidgetLogoParams, replyBody, replyParams, replySettingsBody, satisfactionSurveyBody, subjectBody, ticketListQuery, ticketStatusCountsQuery, transitionBody, validationProblem, widgetAppearanceBody, widgetLogoParams, workflowParams } from '../schemas';

const ID = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

describe('the query of the ticket list', () => {
  it('accepts every filter the API has, as the strings of a query', () => {
    const query = ticketListQuery.parse({
      productId: ID,
      ownerTeamId: ID,
      statusCategory: 'OPEN',
      assignee: 'me',
      sort: 'priority',
      number: 'IBU-1042',
      priority: 'URGENT',
      topicId: ID,
      discarded: 'true',
      limit: '30',
      cursor: 'abc',
    });
    expect(query).toMatchObject({ productId: ID, assignee: ['me'], sort: 'priority', priority: ['URGENT'], discarded: 'true', limit: 30, cursor: 'abc' });
  });

  // ADR-0078 §5: the Zendesk number of an imported ticket, digits only, passed on as the API takes it.
  it('accepts the Zendesk number of an imported ticket, and refuses one that is not a number', () => {
    expect(ticketListQuery.parse({ zendeskNumber: '12345' })).toMatchObject({ zendeskNumber: '12345' });
    for (const zendeskNumber of ['zendesk:12345', '012345', 'IBU-1', '']) expect(ticketListQuery.safeParse({ zendeskNumber }).success).toBe(false);
  });

  // The API takes several values of these filters as the parameter repeated (`?priority=HIGH&priority=URGENT`); the BFF passes them on as a list.
  it('accepts several values of a multi-value filter, as the parameter repeated, and one value as a list of one', () => {
    expect(ticketListQuery.parse({ priority: ['HIGH', 'URGENT'], assignee: ['me', 'unassigned', ID], statusCategory: ['NEW', 'OPEN'], ownerTeamId: [ID], topicId: ID })).toMatchObject({
      priority: ['HIGH', 'URGENT'],
      assignee: ['me', 'unassigned', ID],
      statusCategory: ['NEW', 'OPEN'],
      ownerTeamId: [ID],
      topicId: [ID],
    });
    expect(ticketListQuery.safeParse({ priority: ['HIGH', 'URGENTE'] }).success).toBe(false);
    expect(ticketListQuery.safeParse({ priority: [] }).success).toBe(false);
  });

  it('accepts one source or several, and refuses one that is not an intake source', () => {
    expect(ticketListQuery.parse({ source: 'EMAIL' })).toMatchObject({ source: ['EMAIL'] });
    expect(ticketListQuery.parse({ source: ['WEB', 'API'] })).toMatchObject({ source: ['WEB', 'API'] });
    expect(ticketListQuery.parse({ source: 'INTERNAL' })).toMatchObject({ source: ['INTERNAL'] }); // ADR-0110 §2
    expect(ticketListQuery.safeParse({ source: 'SLACK' }).success).toBe(false);
    expect(ticketStatusCountsQuery.parse({ productId: ID, source: 'WEB' })).toMatchObject({ source: ['WEB'] });
    expect(ticketSearchBody.parse({ q: 'login', source: ['EMAIL'] })).toMatchObject({ source: ['EMAIL'] });
    expect(ticketSearchBody.safeParse({ q: 'login', source: ['email'] }).success).toBe(false);
  });

  it('accepts the scope of a topic filter (ADR-0042) and refuses one the API does not have', () => {
    expect(ticketListQuery.parse({ topicId: ID, topicScope: 'subtree' })).toEqual({ topicId: [ID], topicScope: 'subtree' });
    expect(ticketListQuery.safeParse({ topicId: ID, topicScope: 'children' }).success).toBe(false);
  });

  it('accepts every sort of the API, the triage one included', () => {
    for (const sort of ['newest', 'oldest', 'priority', 'triage', 'due', 'subject', 'status', 'assignee', 'lastMessage', 'customField']) expect(ticketListQuery.parse({ sort }).sort).toBe(sort);
    expect(ticketListQuery.parse({ sort: 'customField', sortCustomFieldId: ID, direction: 'desc' })).toEqual({ sort: 'customField', sortCustomFieldId: ID, direction: 'desc' });
    expect(ticketListQuery.safeParse({ sort: 'subject', direction: 'up' }).success).toBe(false);
  });

  it('accepts unassigned or an agent id as the assignee', () => {
    expect(ticketListQuery.parse({ assignee: 'unassigned' }).assignee).toEqual(['unassigned']);
    expect(ticketListQuery.parse({ assignee: ID }).assignee).toEqual([ID]);
  });

  // ADR-0064 §3: each column of the board asks for the tickets of one status.
  it('passes on the status of a column of the board', () => {
    expect(ticketListQuery.parse({ productId: ID, statusId: ID })).toEqual({ productId: ID, statusId: ID });
    expect(ticketListQuery.safeParse({ statusId: 'open' }).success).toBe(false);
  });

  it.each([
    ['a status category the API does not have', { statusCategory: 'DONE' }],
    ['a priority the API does not have', { priority: 'URGENTE' }],
    ['a sort the API does not have', { sort: 'oldest-first' }],
    ['an assignee that is neither a keyword nor an id', { assignee: 'someone' }],
    ['a ticket number that is not one', { number: 'ibu-1042; drop' }],
    ['an id that is not one', { productId: 'x' }],
    ['a limit that is not a number', { limit: 'many' }],
    ['a limit over what the API allows', { limit: '101' }],
    ['discarded=false, which is the default and not a filter', { discarded: 'false' }],
    ['a parameter the API does not know', { admin: 'true' }],
  ])('refuses %s', (_label, query) => {
    expect(() => ticketListQuery.parse(query)).toThrow(ZodError);
  });
});

// ADR-0064 §5: the counts of the board's columns take the list's filters, never its cursor, sort or limit, and always name the product.
describe('the query of the counts by status', () => {
  const OTHER = '1e6f7d2f-7b2c-4b4d-8a1f-2d3e4f5a6b7c';

  it('accepts the filters of the list and the statuses to count, comma-joined', () => {
    const query = ticketStatusCountsQuery.parse({
      productId: ID,
      ownerTeamId: ID,
      statusCategory: 'OPEN',
      assignee: 'me',
      number: 'IBU-1042',
      priority: 'URGENT',
      topicId: ID,
      topicScope: 'subtree',
      companyId: ID,
      contactId: ID,
      breached: 'true',
      statusIds: `${ID},${OTHER}`,
    });
    expect(query).toMatchObject({ productId: ID, statusCategory: ['OPEN'], assignee: ['me'], statusIds: `${ID},${OTHER}` }); // several values each, as in the list
  });

  // ADR-0159 §6: «Vencidos» and «En riesgo», each alone, or the tickets of either (`slaAtRisk`), in the list, the counts and the search.
  it.each(['slaAtRisk', 'slaAtRiskOnly'] as const)('accepts the flag %s where the inbox asks for it, and only as on', (flag) => {
    expect(ticketListQuery.parse({ [flag]: 'true' })).toMatchObject({ [flag]: 'true' });
    expect(ticketStatusCountsQuery.parse({ productId: ID, [flag]: 'true' })).toMatchObject({ [flag]: 'true' });
    expect(ticketSearchBody.parse({ q: 'factura', [flag]: true })).toMatchObject({ [flag]: true });
    expect(ticketListQuery.safeParse({ [flag]: 'yes' }).success).toBe(false);
  });

  it('accepts up to 50 statuses and refuses more', () => {
    expect(ticketStatusCountsQuery.safeParse({ productId: ID, statusIds: Array(50).fill(ID).join(',') }).success).toBe(true);
    expect(ticketStatusCountsQuery.safeParse({ productId: ID, statusIds: Array(51).fill(ID).join(',') }).success).toBe(false);
  });

  it.each([
    ['no product', {}],
    ['a cursor', { productId: ID, cursor: 'abc' }],
    ['a sort', { productId: ID, sort: 'triage' }],
    ['a limit', { productId: ID, limit: '30' }],
    ['a status id that is not one', { productId: ID, statusIds: `${ID},open` }],
    ['an empty list of statuses', { productId: ID, statusIds: '' }],
    ['a list with a trailing comma', { productId: ID, statusIds: `${ID},` }],
    ['a parameter the API does not know', { productId: ID, admin: 'true' }],
  ])('refuses %s', (_label, query) => {
    expect(ticketStatusCountsQuery.safeParse(query).success).toBe(false);
  });
});

describe('the problem of a malformed request', () => {
  it('is a 422 VALIDATION_FAILED that points at the fields and never repeats what was sent', () => {
    let error: unknown;
    try {
      ticketListQuery.parse({ priority: 'secret-value@example.test', limit: '999' });
    } catch (caught) {
      error = caught;
    }
    const problem = validationProblem(error as ZodError);
    expect(problem.statusCode).toBe(422);
    expect(problem.data.code).toBe('VALIDATION_FAILED');
    expect(problem.data.errors.map((e) => e.pointer).sort()).toEqual(['/limit', '/priority/0']); // a filter of several values points at the value: the first, and only, one here
    expect(JSON.stringify(problem)).not.toContain('secret-value');
  });

  it('points at each unknown field of a strict object, one pointer per field', () => {
    let error: unknown;
    try {
      ticketListQuery.parse({ surprise: '1', other: '2' });
    } catch (caught) {
      error = caught;
    }
    expect(validationProblem(error as ZodError).data.errors.map((e) => e.pointer).sort()).toEqual(['/other', '/surprise']);
  });
});

// ADR-0063 §3: `null` takes the ticket away from who has it; anything else must be an agent id.
describe('the assignee of a ticket', () => {
  const agentId = '0190a8f1-1e2b-7c3d-8e4f-5a6b7c8d9e0f';

  it('passes an agent id, and null to unassign', () => {
    expect(assigneeBody.parse({ agentId })).toEqual({ agentId });
    expect(assigneeBody.parse({ agentId: null })).toEqual({ agentId: null });
  });

  it('refuses a missing, empty or malformed agent, and an unknown field', () => {
    for (const body of [{}, { agentId: '' }, { agentId: 'me' }, { agentId, extra: true }]) expect(assigneeBody.safeParse(body).success).toBe(false);
  });
});

// ADR-0110 §3: the confirmation to resolve a ticket with open dependencies rides along with the status, and only as a boolean.
describe('a change of status', () => {
  const STATUS = '00000000-0000-7000-8000-0000000000c1';

  it('takes the status alone or with the confirmation to resolve with open dependencies', () => {
    expect(transitionBody.parse({ statusId: STATUS })).toEqual({ statusId: STATUS });
    expect(transitionBody.parse({ statusId: STATUS, confirmOpenDependencies: true })).toEqual({ statusId: STATUS, confirmOpenDependencies: true });
  });

  it.each([['a confirmation that is not a boolean', { statusId: STATUS, confirmOpenDependencies: 'true' }], ['anything else', { statusId: STATUS, force: true }]])('refuses %s', (_, body) => {
    expect(transitionBody.safeParse(body).success).toBe(false);
  });
});

// ADR-0110: the product setting, a request opened from a ticket and the interlocutor's message, shape only; who may and which products take requests are the API's.
describe('the internal requests', () => {
  it('sets whether a product receives internal requests with a boolean alone', () => {
    expect(internalRequestSettingsBody.parse({ receivesInternalRequests: true })).toEqual({ receivesInternalRequests: true });
    expect(internalRequestSettingsBody.safeParse({ receivesInternalRequests: 'true' }).success).toBe(false);
    expect(internalRequestSettingsBody.safeParse({ receivesInternalRequests: true, extra: 1 }).success).toBe(false);
  });

  it('opens a request with the product, the subject, the description and, optionally, a topic, trimmed', () => {
    expect(openInternalRequestBody.parse({ targetProductId: ID, subject: '  VPN caída ', description: 'No conecta desde ayer' })).toEqual({ targetProductId: ID, subject: 'VPN caída', description: 'No conecta desde ayer' });
    expect(openInternalRequestBody.parse({ targetProductId: ID, subject: 'VPN', description: 'x', topicId: ID }).topicId).toBe(ID);
  });

  it('passes the internal notes to copy into the new ticket', () => {
    expect(openInternalRequestBody.parse({ targetProductId: ID, subject: 'VPN', description: 'x', noteIds: [ID] }).noteIds).toEqual([ID]);
  });

  it.each([
    ['a product that is not an id', { targetProductId: 'TI', subject: 'VPN', description: 'x' }],
    ['an empty subject', { targetProductId: ID, subject: '   ', description: 'x' }],
    ['a subject over 200 characters', { targetProductId: ID, subject: 'a'.repeat(201), description: 'x' }],
    ['a description over 20000 characters', { targetProductId: ID, subject: 'VPN', description: 'a'.repeat(20_001) }],
    ['a topic that is not an id', { targetProductId: ID, subject: 'VPN', description: 'x', topicId: 'Redes' }],
    ['a note that is not an id', { targetProductId: ID, subject: 'VPN', description: 'x', noteIds: ['note'] }],
    ['more than 50 notes', { targetProductId: ID, subject: 'VPN', description: 'x', noteIds: Array.from({ length: 51 }, () => ID) }],
    ['anything else', { targetProductId: ID, subject: 'VPN', description: 'x', copyMessages: true }],
  ])('refuses a request with %s', (_, body) => {
    expect(openInternalRequestBody.safeParse(body).success).toBe(false);
  });

  it('takes a message to the other product of 1 to 20000 characters', () => {
    expect(internalRequestReplyBody.parse({ body: ' Gracias ' })).toEqual({ body: 'Gracias' });
    expect(internalRequestReplyBody.safeParse({ body: '  ' }).success).toBe(false);
    expect(internalRequestReplyBody.safeParse({ body: 'a'.repeat(20_001) }).success).toBe(false);
    expect(internalRequestReplyBody.safeParse({ body: 'x', visibility: 'INTERNAL' }).success).toBe(false);
  });

  it('names a dependency by the two ticket ids', () => {
    expect(dependencyParams.parse({ id: ID, dependentId: ID })).toEqual({ id: ID, dependentId: ID });
    expect(dependencyParams.safeParse({ id: ID, dependentId: 'TI-4' }).success).toBe(false);
  });
});

describe('the version of a workflow in the address', () => {
  it('is a whole number the API can hold', () => {
    expect(workflowParams.parse({ productId: ID, number: '12' }).number).toBe('12');
    expect(() => workflowParams.parse({ productId: ID, number: '9007199254740993' })).toThrow(ZodError);
    expect(() => workflowParams.parse({ productId: ID, number: '0' })).toThrow(ZodError);
  });
});

// Product decision (2026-10-09): names are measured in characters (code points of the NFC form), as the API counts them; the BFF never refuses what the API takes.
describe('the length of a name or a subject, in characters', () => {
  it.each([
    ['a configuration name', (v: string) => nameBody.safeParse({ name: v }).success, 100],
    ['a topic name', (v: string) => addTopicBody.safeParse({ name: v }).success, 100],
    ['a company name', (v: string) => companyBody.safeParse({ name: v }).success, 200],
    ['a subject', (v: string) => subjectBody.safeParse({ subject: v }).success, 200],
  ] as const)('%s takes as many characters outside the BMP or composed as the API, and not one more', (_, accepts, max) => {
    expect(accepts('\u{1F600}'.repeat(max))).toBe(true);
    expect(accepts('e\u0301'.repeat(max))).toBe(true);
    expect(accepts('\u{1F600}'.repeat(max + 1))).toBe(false);
  });
});

describe('replies to the customer and their settings (ADR-0008, ADR-0048)', () => {
  const ID = '0191f1c2-3b4a-7c5d-8e6f-0123456789ab';

  it('takes the text of a reply only, and names a reply by ticket and message ids', () => {
    expect(replyBody.parse({ body: 'Hola' })).toEqual({ body: 'Hola' });
    expect(() => replyBody.parse({ body: 'Hola', visibility: 'INTERNAL' })).toThrow(ZodError);
    expect(() => replyBody.parse({ body: '' })).toThrow(ZodError);
    expect(replyParams.parse({ id: ID, messageId: ID })).toEqual({ id: ID, messageId: ID });
    expect(() => replyParams.parse({ id: ID, messageId: 'm-1' })).toThrow(ZodError);
  });

  // ADR-0087 §1: the limit is on the stored markdown, the SDK's one number (25,000), for a reply and for a note alike.
  it('takes the markdown of a reply or a note up to the 25,000 characters the API takes, and not one more', () => {
    for (const schema of [replyBody, noteBody]) {
      expect(schema.parse({ body: 'x'.repeat(25_000) }).body).toHaveLength(25_000);
      expect(() => schema.parse({ body: 'x'.repeat(25_001) })).toThrow(ZodError);
    }
  });

  // ADR-0087 §3, T11: a common reply is written in the same editor, so its markdown takes the same limit.
  it('takes the markdown of a common reply up to the 25,000 characters the API takes, and not one more', () => {
    const request = { group: { kind: 'RELATED', ticketId: ID }, ticketIds: [ID] };
    expect(commonReplyBody.parse({ ...request, body: 'x'.repeat(25_000) }).body).toHaveLength(25_000);
    expect(() => commonReplyBody.parse({ ...request, body: 'x'.repeat(25_001) })).toThrow(ZodError);
  });

  // ADR-0076 §3, ADR-0173 §5: a common reply goes to one of three groups, each with its own ids and nothing else.
  it('takes the related tickets, those of an escalation and those of a bulletin, from one of them, as the group of a common reply', () => {
    const request = { ticketIds: [ID], body: 'Hola' };
    for (const group of [{ kind: 'RELATED', ticketId: ID }, { kind: 'ESCALATION', escalationId: ID }, { kind: 'BULLETIN', bulletinId: ID, ticketId: ID }]) {
      expect(commonReplyBody.parse({ ...request, group })).toEqual({ ...request, group });
    }
    for (const group of [{ kind: 'BULLETIN', bulletinId: ID }, { kind: 'BULLETIN', ticketId: ID }, { kind: 'RELATED', ticketId: ID, bulletinId: ID }]) expect(() => commonReplyBody.parse({ ...request, group })).toThrow(ZodError);
  });

  it('names a file of the signature by its product and its id', () => {
    expect(signatureFileParams.parse({ productId: ID, attachmentId: ID })).toEqual({ productId: ID, attachmentId: ID });
    expect(() => signatureFileParams.parse({ productId: ID, attachmentId: 'logo' })).toThrow(ZodError);
  });

  it('takes the reply settings the API takes, and nothing else', () => {
    const settings = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: '{{agent.displayName}}', customerLanguage: 'es' };
    expect(replySettingsBody.parse(settings)).toEqual(settings);
    expect(replySettingsBody.parse({ ...settings, signature: null })).toEqual({ ...settings, signature: null });
    // ADR-0087 A3: the markdown of the signature, up to 2,000 characters.
    expect(replySettingsBody.parse({ ...settings, signature: 'x'.repeat(2000) }).signature).toHaveLength(2000);
    // Characters of the trimmed NFC text, as the API counts them: never what a UTF-16 length would say.
    expect(replySettingsBody.parse({ ...settings, signature: '\u{1F600}'.repeat(1000) }).signature).toHaveLength(2000);
    expect(replySettingsBody.parse({ ...settings, signature: `  ${'e\u0301'.repeat(1000)}  ` }).signature).toBe('\u00e9'.repeat(1000));
    for (const change of [{ undoWindowSeconds: 61 }, { undoWindowSeconds: 1.5 }, { senderName: 'AGENT' }, { customerLanguage: 'pt' }, { signature: 'x'.repeat(2001) }, { replyTo: 'x' }]) {
      expect(() => replySettingsBody.parse({ ...settings, ...change })).toThrow(ZodError);
    }
  });

  it('takes the quote of the reply, optional as the API takes it (ADR-0073 §3)', () => {
    const settings = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es' };
    for (const quoteMode of ['NONE', 'LAST_CUSTOMER_MESSAGE']) expect(replySettingsBody.parse({ ...settings, quoteMode })).toEqual({ ...settings, quoteMode });
    expect(replySettingsBody.parse(settings)).toEqual(settings);
    for (const quoteMode of ['ALL', null, '']) expect(() => replySettingsBody.parse({ ...settings, quoteMode })).toThrow(ZodError);
  });

});

describe('the escalations (ADR-0055)', () => {
  it('takes an escalation with its texts trimmed and measured as the API measures them', () => {
    expect(escalateBody.parse({ teamId: ID, reason: '  Falla la exportación ', summary: 'Resumen' })).toEqual({ teamId: ID, reason: 'Falla la exportación', summary: 'Resumen' });
    expect(escalateBody.parse({ teamId: ID, reason: 'é'.repeat(1000), summary: 'x'.repeat(5000) }).reason).toBe('é'.repeat(1000));
    for (const body of [{ teamId: ID, reason: 'x', summary: '  ' }, { teamId: ID, reason: 'x'.repeat(1001), summary: 'y' }, { teamId: 'team', reason: 'x', summary: 'y' }, { teamId: ID, reason: 'x', summary: 'y', ticketIds: [ID] }]) {
      expect(() => escalateBody.parse(body)).toThrow(ZodError);
    }
  });

  it('reads the queue of one team, with or without a state', () => {
    expect(escalationQueueQuery.parse({ teamId: ID })).toEqual({ teamId: ID });
    expect(escalationQueueQuery.parse({ teamId: ID, state: 'AWAITING_INFORMATION', limit: '25', cursor: 'c' })).toEqual({ teamId: ID, state: 'AWAITING_INFORMATION', limit: 25, cursor: 'c' });
    expect(escalationQueueQuery.parse({ productId: ID, state: 'closed' })).toEqual({ productId: ID, state: 'closed' }); // ADR-0129 §6: every team the agent reads
    expect(escalationQueueQuery.parse({ teamId: ID, productId: ID })).toEqual({ teamId: ID, productId: ID });
    // ADR-0134 §1: «Asignada a: Mí», the only value.
    expect(escalationQueueQuery.parse({ teamId: ID, assignee: 'me' })).toEqual({ teamId: ID, assignee: 'me' });
    expect(escalationQueueQuery.safeParse({ teamId: ID, assignee: ID }).success).toBe(false);
    expect(escalationStateCountsQuery.parse({ productId: ID, assignee: 'me' })).toEqual({ productId: ID, assignee: 'me' });
    expect(escalationStateCountsQuery.safeParse({ productId: ID, assignee: 'all' }).success).toBe(false);
    for (const query of [{}, { state: 'PENDING' }, { teamId: ID, state: 'OPEN' }, { teamId: ID, state: 'all' }, { teamId: ID, limit: '0' }, { teamId: ID, scope: 'all' }]) expect(() => escalationQueueQuery.parse(query)).toThrow(ZodError);
    expect(escalationStateCountsQuery.parse({ productId: ID, state: 'open', states: 'PENDING,RESOLVED' })).toEqual({ productId: ID, state: 'open', states: 'PENDING,RESOLVED' });
    for (const query of [{}, { teamId: ID, limit: '5' }, { teamId: ID, states: 'PENDING,' }, { teamId: ID, states: 'open' }]) expect(() => escalationStateCountsQuery.parse(query)).toThrow(ZodError);
  });

  it('reads «Mis derivaciones» in its three views, with a state for any of them (ADR-0062 §3, ADR-0129 §6)', () => {
    expect(myEscalationsQuery.parse({})).toEqual({});
    expect(myEscalationsQuery.parse({ scope: 'opened', state: 'closed', limit: '25', cursor: 'c' })).toEqual({ scope: 'opened', state: 'closed', limit: 25, cursor: 'c' });
    expect(myEscalationsQuery.parse({ scope: 'assigned' })).toEqual({ scope: 'assigned' });
    for (const query of [{ scope: 'all', state: 'closed' }, { state: 'all' }, { scope: 'assigned', state: 'RESOLVED' }]) expect(() => myEscalationsQuery.parse(query)).not.toThrow();
    for (const query of [{ scope: 'team' }, { scope: 'opened', state: 'OPEN' }, { teamId: ID }]) expect(() => myEscalationsQuery.parse(query)).toThrow(ZodError);
    expect(myEscalationStateCountsQuery.parse({ scope: 'opened', state: 'closed', states: 'RESOLVED' })).toEqual({ scope: 'opened', state: 'closed', states: 'RESOLVED' });
    for (const query of [{ limit: '5' }, { states: 'nope' }]) expect(() => myEscalationStateCountsQuery.parse(query)).toThrow(ZodError);
  });

  // ADR-0161 §8, §9: «Vencidas» and «En riesgo» for the lists and their counts, the order of a column for the lists only.
  it.each([
    ['the queue', escalationQueueQuery, escalationStateCountsQuery, { teamId: ID }],
    ['«Mis derivaciones»', myEscalationsQuery, myEscalationStateCountsQuery, { scope: 'opened' }],
  ] as const)('takes the SLA filters and the order of a column for %s', (_label, list, counts, base) => {
    for (const filter of [{ breached: 'true' }, { slaAtRiskOnly: 'true' }]) {
      expect(list.parse({ ...base, ...filter })).toEqual({ ...base, ...filter });
      expect(counts.parse({ ...base, ...filter })).toEqual({ ...base, ...filter });
    }
    expect(() => list.parse({ ...base, breached: 'false' })).toThrow(ZodError);
    for (const sort of ['priority', 'subject', 'due', 'state', 'team', 'assignee', 'opened']) expect(list.parse({ ...base, sort, direction: 'desc' })).toEqual({ ...base, sort, direction: 'desc' });
    for (const order of [{ sort: 'level' }, { sort: 'due', direction: 'down' }]) expect(() => list.parse({ ...base, ...order })).toThrow(ZodError);
    expect(() => counts.parse({ ...base, sort: 'due' })).toThrow(ZodError);
  });

  it('redirects to a team by id, with a reason', () => {
    expect(escalationRedirectBody.parse({ teamId: ID, reason: ' Es de facturación ' })).toEqual({ teamId: ID, reason: 'Es de facturación' });
    expect(() => escalationRedirectBody.parse({ teamId: ID })).toThrow(ZodError);
  });
});

describe('the satisfaction survey settings (ADR-0086, ADR-0089)', () => {
  const body = { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: true, template: null };

  it('takes the least role that sees the CSAT report, or leaves it out for the API to keep', () => {
    expect(satisfactionSurveyBody.parse({ ...body, reportMinimumRole: 'SUPERVISOR' }).reportMinimumRole).toBe('SUPERVISOR');
    expect(satisfactionSurveyBody.parse(body)).not.toHaveProperty('reportMinimumRole');
    expect(satisfactionSurveyBody.safeParse({ ...body, reportMinimumRole: 'TENANT_ADMIN' }).success).toBe(false);
  });

  it('takes the viewer as the least role that sees the CSAT report (ADR-0121 §5)', () => {
    expect(satisfactionSurveyBody.parse({ ...body, reportMinimumRole: 'VIEWER' }).reportMinimumRole).toBe('VIEWER');
  });

  it('takes the archived mark of each reason, optional, and up to 100 reasons archived included (ADR-0089 §2)', () => {
    const reason = { id: ID, text: 'Lento' };
    expect(satisfactionSurveyBody.parse({ ...body, lowRatingReasons: [{ ...reason, archived: true }] }).lowRatingReasons).toEqual([{ ...reason, archived: true }]);
    expect(satisfactionSurveyBody.parse({ ...body, lowRatingReasons: [reason] }).lowRatingReasons).toEqual([reason]);
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `00000000-0000-7000-8000-${(0xd000 + i).toString(16).padStart(12, '0')}`, text: `R${String(i)}`, archived: true }));
    expect(satisfactionSurveyBody.safeParse({ ...body, lowRatingReasons: many(100) }).success).toBe(true);
    expect(satisfactionSurveyBody.safeParse({ ...body, lowRatingReasons: many(101) }).success).toBe(false);
  });

  it('takes the companies and topics that never receive the survey, optional, up to 100 ids each (ADR-0086 §11)', () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => `00000000-0000-7000-8000-${(0xe000 + i).toString(16).padStart(12, '0')}`);
    for (const field of ['excludedCompanyIds', 'excludedTopicIds'] as const) {
      expect(satisfactionSurveyBody.parse(body)).not.toHaveProperty(field);
      expect(satisfactionSurveyBody.parse({ ...body, [field]: ids(100) })[field]).toHaveLength(100);
      expect(satisfactionSurveyBody.safeParse({ ...body, [field]: ids(101) }).success).toBe(false);
      expect(satisfactionSurveyBody.safeParse({ ...body, [field]: ['acme'] }).success).toBe(false);
    }
  });
});

// ADR-0092 §6: the suggestions of companies, a page at a time, with or without the dismissed ones, and one of them by its domain.
describe('the company suggestions', () => {
  it('reads a page with or without the dismissed ones, and nothing else', () => {
    expect(companySuggestionsQuery.parse({})).toEqual({});
    expect(companySuggestionsQuery.parse({ includeDismissed: 'true', limit: '50', cursor: 'abc' })).toEqual({ includeDismissed: 'true', limit: 50, cursor: 'abc' });
    expect(companySuggestionsQuery.parse({ includeDismissed: 'false' })).toEqual({ includeDismissed: 'false' });
    expect(() => companySuggestionsQuery.parse({ includeDismissed: 'yes' })).toThrow(ZodError);
    expect(() => companySuggestionsQuery.parse({ limit: '101' })).toThrow(ZodError);
    expect(() => companySuggestionsQuery.parse({ q: 'acme' })).toThrow(ZodError);
  });

  it('names a suggestion by its domain, bounded here; what is a domain is the API\'s to say', () => {
    expect(companySuggestionParams.parse({ domain: 'acme.cl' })).toEqual({ domain: 'acme.cl' });
    expect(() => companySuggestionParams.parse({ domain: '' })).toThrow(ZodError);
    expect(() => companySuggestionParams.parse({ domain: 'a'.repeat(513) })).toThrow(ZodError);
  });
});

describe('the tags (ADR-0091)', () => {
  it('filters the list by tags of the ticket and of its company, each as the parameter repeated or one value', () => {
    expect(ticketListQuery.parse({ tagId: [ID, ID], companyTagId: ID })).toMatchObject({ tagId: [ID, ID], companyTagId: [ID] });
    expect(ticketListQuery.safeParse({ tagId: 'churn' }).success).toBe(false);
    expect(ticketStatusCountsQuery.parse({ productId: ID, tagId: ID, companyTagId: ID })).toMatchObject({ tagId: [ID], companyTagId: [ID] });
    expect(ticketSearchBody.parse({ q: 'login', tagId: [ID], companyTagId: [ID] })).toMatchObject({ tagId: [ID], companyTagId: [ID] });
  });

  it('takes every color of the palette the SDK publishes', () => {
    expect(Object.values(TagColor)).toEqual(['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']);
    for (const color of Object.values(TagColor)) {
      expect(addTagBody.parse({ name: 'VIP', color }).color).toBe(color);
      expect(tagColorBody.parse({ color }).color).toBe(color);
    }
  });

  it('takes a name of 1 to 50 characters and a color of the palette or none, and nothing else', () => {
    expect(addTagBody.parse({ name: '  Riesgo de churn ', color: 'red' })).toEqual({ name: 'Riesgo de churn', color: 'red' });
    expect(addTagBody.parse({ name: '😀'.repeat(50) }).name).toHaveLength(100);
    expect(addTagBody.safeParse({ name: 'a'.repeat(51) }).success).toBe(false);
    expect(addTagBody.safeParse({ name: '  ' }).success).toBe(false);
    expect(addTagBody.safeParse({ name: 'VIP', color: 'black' }).success).toBe(false);
    expect(addTagBody.safeParse({ name: 'VIP', productId: ID }).success).toBe(false);
    expect(tagColorBody.parse({ color: null })).toEqual({ color: null });
  });

  it('changes the tags of a ticket by ids to add and to remove, and sets the whole set of a company', () => {
    expect(ticketTagsBody.parse({ add: [ID], remove: [] })).toEqual({ add: [ID], remove: [] });
    expect(ticketTagsBody.safeParse({ add: [ID] }).success).toBe(false);
    expect(ticketTagsBody.safeParse({ add: ['VIP'], remove: [] }).success).toBe(false);
    expect(companyTagsBody.parse({ tagIds: [] })).toEqual({ tagIds: [] });
    expect(companyTagsBody.safeParse({ tagIds: Array.from({ length: 51 }, () => ID) }).success).toBe(false);
  });
});

describe('the widget appearance of a product (ADR-0107 §17)', () => {
  it('takes the options the API takes, every one optional, and passes them on as they are', () => {
    const body = { theme: 'auto', variant: 'chat', font: 'host', radius: 0, tasu: false, seal: true, colors: { light: { accent: '#0F766E', headerInk: '#ffffff' }, dark: {} } };
    expect(widgetAppearanceBody.parse(body)).toEqual(body);
    expect(widgetAppearanceBody.parse({})).toEqual({});
  });

  it.each([
    ['a logo, which changes through its own routes', { logo: { light: 'abc' } }],
    ['an unknown option', { shadow: true }],
    ['an unknown colour role', { colors: { light: { link: '#000000' } } }],
    ['an unknown theme of colours', { colors: { sepia: { ink: '#000000' } } }],
    ['a colour that is not #rrggbb', { colors: { light: { ink: '#000' } } }],
    ['a radius that is not whole', { radius: 2.5 }],
    ['a radius over 24', { radius: 25 }],
    ['a null option, since only an absent one inherits', { font: null }],
    ['a theme the widget does not have', { theme: 'sepia' }],
    ['a list', []],
  ])('refuses %s', (_label, body) => {
    expect(widgetAppearanceBody.safeParse(body).success).toBe(false);
  });

  it('names a logo by its product and one of the two themes', () => {
    expect(widgetLogoParams.parse({ productId: ID, theme: 'dark' })).toEqual({ productId: ID, theme: 'dark' });
    expect(widgetLogoParams.safeParse({ productId: ID, theme: 'auto' }).success).toBe(false);
    expect(widgetLogoParams.safeParse({ productId: 'x', theme: 'light' }).success).toBe(false);
  });

  it('names a logo of the organization by one of the two themes only', () => {
    expect(organizationWidgetLogoParams.parse({ theme: 'light' })).toEqual({ theme: 'light' });
    expect(organizationWidgetLogoParams.safeParse({ theme: 'auto' }).success).toBe(false);
  });
});

// ADR-0121: a product role may be VIEWER; a workflow edge and the time in status report never take it as their minimum (a viewer changes no status and reads no such report).
describe('the roles of a product', () => {
  const edge = (minimumRole: string) => ({ basedOnVersion: 1, transitions: [{ fromStatusId: '0195f9a6-7c1e-7000-8000-000000000001', toStatusId: '0195f9a6-7c1e-7000-8000-000000000002', conditions: { minimumRole } }] });

  it.each(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'])('grant %s', (role) => {
    expect(grantRoleBody.parse({ role })).toEqual({ role });
  });

  it('grant no role the API does not know', () => {
    expect(grantRoleBody.safeParse({ role: 'TENANT_ADMIN' }).success).toBe(false);
  });

  it('keep the viewer out of the minimum role of a workflow edge and of the time in status report', () => {
    expect(publishWorkflowBody.safeParse(edge('AGENT')).success).toBe(true);
    expect(publishWorkflowBody.safeParse(edge('VIEWER')).success).toBe(false);
    expect(timeInStatusReportBody.safeParse({ minimumRole: 'AGENT' }).success).toBe(true);
    expect(timeInStatusReportBody.safeParse({ minimumRole: 'VIEWER' }).success).toBe(false);
  });
});
