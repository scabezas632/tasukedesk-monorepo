import { describe, expect, it } from 'vitest';
import { factsOf } from '../audit-entry.js';

describe('factsOf (allowlist: only ids and the known state facts survive)', () => {
  it('keeps ids, previous and new state, counts and categories', () => {
    expect(factsOf({ ticketId: 't-1', id: 'x', from: 'OPEN', to: 'SOLVED', status: 'OPEN', statusCategory: 'SOLVED', count: 3 })).toEqual({
      ticketId: 't-1',
      id: 'x',
      from: 'OPEN',
      to: 'SOLVED',
      status: 'OPEN',
      statusCategory: 'SOLVED',
      count: 3,
    });
  });

  it('keeps the identity facts: a role, a provider name and the platform admin mark (never a subject or an e-mail)', () => {
    expect(factsOf({ agentId: 'a-1', productId: 'p-1', role: 'AGENT', provider: 'google', platformAdmin: true, subject: 's-1', email: 'x' })).toEqual({
      agentId: 'a-1', productId: 'p-1', role: 'AGENT', provider: 'google', platformAdmin: true,
    });
  });

  // ADR-0170 §10: the trail tells who published which version of an article, when it is reviewed next, and what a product turned on in its academy.
  it('keeps the facts of the academy, on its own events only (never a title, a text nor the name of the academy)', () => {
    const [article, product, owner] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000a3'];
    const texts = { title: 'Cambiar la clave', academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia' };
    expect(factsOf({ articleId: article, productId: product, number: 3, ...texts }, 'knowledge.article-published')).toEqual({ articleId: article, productId: product, number: 3 });
    expect(factsOf({ articleId: article, productId: product, ownerId: owner, reviewOn: '2027-06-24', ...texts }, 'knowledge.article-review-changed')).toEqual({ articleId: article, productId: product, ownerId: owner, reviewOn: '2027-06-24' });
    expect(factsOf({ articleId: article, productId: product, reviewOn: '2027-06-24' }, 'knowledge.article-renewed')).toEqual({ articleId: article, productId: product, reviewOn: '2027-06-24' });
    const settings = { productId: product, keys: ['suggestsArticles', 'academyName', 'academyUrl', 'sharesCertificates', 'showsCompanyProgress'], suggestsArticles: true, sharesCertificates: false, showsCompanyProgress: true };
    expect(factsOf({ ...settings, ...texts }, 'knowledge.settings-changed')).toEqual(settings);
    expect(factsOf({ productId: product, suggestsArticles: 'jane wrote', sharesCertificates: 'and more', showsCompanyProgress: 'and more' }, 'knowledge.settings-changed')).toEqual({ productId: product });
    const portal = { groupId: owner, keys: ['on', 'domain', 'welcome'], on: true };
    expect(factsOf({ ...portal, domain: 'academia.example.com' }, 'knowledge.academy-portal-changed')).toMatchObject(portal);
    expect(factsOf({ productId: product, on: 'jane wrote' }, 'knowledge.academy-portal-changed')).toEqual({ productId: product });
    const exam = { articleId: article, productId: product, enabled: true, number: 2 };
    expect(factsOf({ ...exam, questions: ['¿Se cierra solo?'], ...texts }, 'knowledge.exam-changed')).toEqual(exam);
    const certificate = { certificateId: owner, productId: product, contactId: '00000000-0000-7000-8000-0000000000a4', articleId: article };
    for (const type of ['issued', 'reissued', 'annulled', 'shared', 'unshared']) expect(factsOf({ ...certificate, name: 'Ana Pérez', code: 'c'.repeat(43), ...texts }, `knowledge.certificate-${type}`)).toEqual(certificate);
    expect(factsOf({ productId: product, number: 'IBU-1', reviewOn: '2027-06-24', suggestsArticles: true }, 'ticketing.ticket-opened')).toEqual({ productId: product });
  });

  it('keeps the installation facts: whether a setting is on (ADR-0070 §5, never a text)', () => {
    expect(factsOf({ enabled: true, text: 'Jane wrote' })).toEqual({ enabled: true });
  });

  it('keeps the products facts: a team level, its change and a product prefix (never a name)', () => {
    expect(factsOf({ teamId: 't-1', productId: 'p-1', level: 1, from: 2, to: 1, prefix: 'IBU', name: 'iBuilder', members: ['a-1'] })).toEqual({
      teamId: 't-1', productId: 'p-1', level: 1, from: 2, to: 1, prefix: 'IBU',
    });
  });

  // ADR-0118 §2: which kind of custom field was added is closed sets only (the contract of products.custom-field-added bounds them); its key, label and options stay out.
  it('keeps the custom field facts: its type, fill mode, source and trust (never its key, label or options)', () => {
    const payload = { productId: 'p-1', fieldId: 'f-1', fieldType: 'SELECT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN', key: 'plan', label: 'Plan', options: [{ value: 'pro', label: 'Pro' }] };
    expect(factsOf(payload)).toEqual({ productId: 'p-1', fieldId: 'f-1', fieldType: 'SELECT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN' });
  });

  // An `externalUserId` would pass the id rule by its spelling: what keeps it out of the trail is the strict contract of
  // the contacts events (no such key, see contacts-events.spec.ts), which the contract keys gate checks for every event.
  it('keeps the contacts facts: ids and the e-mail domain of a company (never a name or an e-mail)', () => {
    expect(factsOf({ contactId: 'c-1', companyId: 'co-1', domain: 'acme.example.com', from: null, to: 'co-1', email: 'jane@acme.example.com', displayName: 'Jane', name: 'Acme' })).toEqual({
      contactId: 'c-1', companyId: 'co-1', domain: 'acme.example.com', from: null, to: 'co-1',
    });
  });

  // `externalId` would pass the id rule by its spelling, and a ticket number or a body is text somebody wrote: what keeps them
  // out of the trail is the strict contract of the ticketing events (see ticketing-events.spec.ts and the contract keys gate).
  it('keeps the ticketing facts: ids, priority, source and visibility (never a body, a number or an external id)', () => {
    const payload = {
      ticketId: 't-1', productId: 'p-1', ownerTeamId: 'team-1', statusId: 's-1', contactId: 'c-1', messageId: 'm-1', topicId: null,
      priority: 'NORMAL', source: 'API', visibility: 'INTERNAL', workflowVersion: 1, from: null, to: 'a-1',
      body: 'please call me', number: 'IBU-1', text: 'x', subject: 'x',
    };
    expect(factsOf(payload)).toEqual({
      ticketId: 't-1', productId: 'p-1', ownerTeamId: 'team-1', statusId: 's-1', contactId: 'c-1', messageId: 'm-1', topicId: null,
      priority: 'NORMAL', source: 'API', visibility: 'INTERNAL', from: null, to: 'a-1',
    });
  });

  // ADR-0035: where a ticket came from is kept as ids and one closed word (FOLLOW_UP or SPLIT). `originKind` is a privacy decision of this list: the
  // contract of the only event that declares it (ticket-opened) bounds it to the two words, which the contract keys gate checks.
  it('keeps where a ticket came from: the kind of origin, the ticket and the message (ids and a closed set), and nothing around them', () => {
    const payload = { ticketId: 't-1', originKind: 'SPLIT', originTicketId: 't-0', originMessageId: 'm-0', originNote: 'the customer wrote please call me', origin: { kind: 'SPLIT' } };
    expect(factsOf(payload)).toEqual({ ticketId: 't-1', originKind: 'SPLIT', originTicketId: 't-0', originMessageId: 'm-0' });
  });

  // The reason a ticket was discarded is one of three words (ADR-0024) and the trail must keep it ("Emite TicketDiscarded ... que queda
  // en la auditoría"). The allowlist is by key name and global, so the contract of EVERY event that declares `reason` has to bound it:
  // the contract keys gate fails on a free text one.
  it('keeps the reason of a discard, the statuses a ticket moved between and their categories (ids and closed sets)', () => {
    const payload = {
      ticketId: 't-1', productId: 'p-1', reason: 'SPAM', previousStatusId: 's-1', fromStatusId: 's-1', toStatusId: 's-2', from: 'NEW', to: 'OPEN', workflowVersion: 2,
      comment: 'it was spam', summary: 'x',
    };
    expect(factsOf(payload)).toEqual({ ticketId: 't-1', productId: 'p-1', reason: 'SPAM', previousStatusId: 's-1', fromStatusId: 's-1', toStatusId: 's-2', from: 'NEW', to: 'OPEN' });
  });

  // ADR-0091 §7: a change of a company's tags stays in the audit, so the trail must answer who added a tag. The set is ids, or it does not enter.
  describe('the agent profile facts (ADR-0102 §7.2: ids, the avatar version and the names of the changed preferences, never a value)', () => {
    const ADMIN = '00000000-0000-7000-8000-0000000000b1';

    it('keeps who removed an avatar or renamed an agent, and the avatar version', () => {
      expect(factsOf({ agentId: 'a-1', avatarVersion: 3, removedBy: ADMIN, reason: 'inappropriate' })).toEqual({ agentId: 'a-1', avatarVersion: 3, removedBy: ADMIN, reason: 'inappropriate' });
      expect(factsOf({ agentId: 'a-1', renamedBy: ADMIN })).toEqual({ agentId: 'a-1', renamedBy: ADMIN });
    });

    it('keeps the names of the preferences that changed, in their order', () => {
      expect(factsOf({ agentId: 'a-1', keys: ['theme', 'timeZone', 'notifications'] })).toEqual({ agentId: 'a-1', keys: ['theme', 'timeZone', 'notifications'] });
    });

    it.each<[string, unknown]>([
      ['a value instead of a name', ['America/Santiago']],
      ['an e-mail address', ['jane@acme.example.com']],
      ['a number', [1]],
      ['an object', [{ theme: 'DARK' }]],
      ['a plain string instead of a list', 'theme'],
      ['an empty list', []],
    ])('drops the whole set of keys when it holds %s: names or nothing', (_, keys) => {
      expect(factsOf({ agentId: 'a-1', keys })).toEqual({ agentId: 'a-1' });
    });
  });

  // ADR-0142 §6: a request to pass the tickets of a product to the current workflow is audited with the statuses it maps, by id, in pairs by position.
  describe('the statuses a pass of tickets to the current workflow maps (two sets of ids)', () => {
    const FROM = '00000000-0000-7000-8000-0000000000a1';
    const TO = '00000000-0000-7000-8000-0000000000a2';

    it('keeps both sets of ids and the target version', () => {
      const payload = { migrationId: '00000000-0000-7000-8000-0000000000a9', productId: 'p-1', to: 3, fromStatusIds: [FROM], toStatusIds: [TO] };
      expect(factsOf(payload, 'ticketing.ticket-migration-requested')).toEqual(payload);
    });

    it.each<[string, unknown]>([
      ['a name', ['Esperando cliente']],
      ['an e-mail address', ['jane@acme.example.com']],
      ['an object', [{ id: FROM }]],
    ])('drops a set that holds %s', (_, fromStatusIds) => {
      expect(factsOf({ productId: 'p-1', fromStatusIds, toStatusIds: [TO] }, 'ticketing.ticket-migration-requested')).toEqual({ productId: 'p-1', toStatusIds: [TO] });
    });
  });

  describe('where a group or a component of Shirase is seen (ADR-0173 §9: ids and whether it is every widget)', () => {
    const WIDGET = '00000000-0000-7000-8000-0000000000a1';

    it('keeps the group, the kind of visibility and the set of widgets', () => {
      const payload = { componentGroupId: WIDGET, visibility: 'SOME', widgetIds: [WIDGET] };
      expect(factsOf(payload, 'bulletins.visibility-changed')).toEqual(payload);
      expect(factsOf({ ...payload, visibility: 'ALL', widgetIds: [] }, 'bulletins.visibility-changed')).toMatchObject({ visibility: 'ALL', widgetIds: [] });
    });

    it('drops a set of widgets that holds anything but ids', () => {
      expect(factsOf({ componentId: WIDGET, widgetIds: ['iBuilder'] }, 'bulletins.visibility-changed')).toEqual({ componentId: WIDGET });
    });
  });

  describe('a report dashboard of several products (ADR-0192 §8: which products, and the least role that sees it)', () => {
    const payload = { reportDashboardId: '00000000-0000-7000-8000-0000000000a1', productIds: ['00000000-0000-7000-8000-0000000000a2'], minimumRole: 'AGENT' };

    it('keeps the ids and the role, and never a name', () => {
      expect(factsOf({ ...payload, name: 'Clientes' }, 'analytics.organization-report-dashboard-updated')).toEqual(payload);
      expect(factsOf({ ...payload, productIds: ['iBuilder'] }, 'analytics.organization-report-dashboard-updated')).not.toHaveProperty('productIds');
    });
  });

  describe('the set of tag ids of a company (the one list the trail keeps)', () => {
    const CHURN = '00000000-0000-7000-8000-0000000000a1';
    const MIGRATION = '00000000-0000-7000-8000-0000000000a2';

    it('keeps the ids, in their order, and an empty set: a company left with no tags is a fact too', () => {
      expect(factsOf({ companyId: 'c-1', productId: 'p-1', tagIds: [MIGRATION, CHURN] })).toEqual({ companyId: 'c-1', productId: 'p-1', tagIds: [MIGRATION, CHURN] });
      expect(factsOf({ tagIds: [] })).toEqual({ tagIds: [] });
    });

    it.each<[string, unknown]>([
      ['a name', [CHURN, 'Riesgo de churn']],
      ['an e-mail address', ['jane@acme.example.com']],
      ['a number', [1]],
      ['a nested list', [[CHURN]]],
      ['an object', [{ id: CHURN }]],
      ['null', [null]],
      ['an id in capitals, which is not how an event carries it', [CHURN.toUpperCase()]],
      ['a plain string instead of a list', CHURN],
    ])('drops the whole value when it holds %s: an id or nothing', (_, tagIds) => {
      expect(factsOf({ companyId: 'c-1', tagIds })).toEqual({ companyId: 'c-1' });
    });

    it.each(['ticketIds', 'agentIds', 'members', 'added', 'removed', 'emails', 'tags'])('does not open the trail to other lists: %s is dropped, even a list of ids', (key) => {
      expect(factsOf({ companyId: 'c-1', [key]: [CHURN] })).toEqual({ companyId: 'c-1' });
    });
  });

  describe('the MCP facts (ADR-0103 §7, decided 2026-11-09: the client and the key id, only on `mcp.*` events)', () => {
    const GRANT = '00000000-0000-7000-8000-0000000000a1';
    const AGENT = '00000000-0000-7000-8000-0000000000a2';

    it('keeps the client of a grant and the provider, never its scopes', () => {
      expect(factsOf({ grantId: GRANT, agentId: AGENT, client: 'claude', provider: 'google', scopes: ['mcp:tickets'] }, 'mcp.grant-issued')).toEqual({
        grantId: GRANT,
        agentId: AGENT,
        client: 'claude',
        provider: 'google',
      });
    });

    it('keeps the id of a rotated signing key, never when it starts signing', () => {
      expect(factsOf({ kid: 'k-2026-11-09', signsFrom: '2026-11-10T00:00:00.000Z' }, 'mcp.signing-key-rotated')).toEqual({ kid: 'k-2026-11-09' });
    });

    it.each([['identity.identity-provider-client-key-added'], ['installation.mcp-clients-configured'], [undefined]])(
      'drops client and kid outside the MCP events (%s): the allowance is scoped, not global',
      (eventType) => {
        expect(factsOf({ agentId: AGENT, client: 'claude', kid: 'k-1' }, eventType)).toEqual({ agentId: AGENT });
      },
    );

    it('still drops an e-mail-like value under client or kid', () => {
      expect(factsOf({ client: 'jane@example.test', kid: 'a@b' }, 'mcp.grant-issued')).toEqual({});
    });
  });

  // ADR-0120 §6: the organization field events and an adoption carry the field id and its key (a bounded identifier), never its label, help or options.
  describe('the organization custom field facts (ADR-0120 §6: the field id and key, only on those events)', () => {
    const FIELD = '00000000-0000-7000-8000-0000000000f1';
    const payload = { fieldId: FIELD, key: 'plan', label: 'Plan', help: 'Lo contratado', options: [{ value: 'pro', label: 'Pro' }] };

    it.each(['products.organization-custom-field-added', 'products.organization-custom-field-changed', 'products.organization-custom-field-archived', 'products.organization-custom-field-restored'])(
      'keeps the field id and key of %s',
      (eventType) => {
        expect(factsOf(payload, eventType)).toEqual({ fieldId: FIELD, key: 'plan' });
      },
    );

    it('keeps the field id, key and product of a promotion', () => {
      expect(factsOf({ ...payload, productId: 'p-1' }, 'products.organization-custom-field-promoted')).toEqual({ fieldId: FIELD, key: 'plan', productId: 'p-1' });
    });

    // ADR-0120 §5-§6: a unification is audited with its ids, the key and the counts of what it rewrote, and only on its own events.
    it('keeps the ids, the key and the counts of a unification, and the counts only there', () => {
      const kept = { unificationId: 'u-1', productId: 'p-1', localFieldId: 'f-0', fieldId: FIELD, key: 'plan', tickets: 120, topicRules: 2, conditions: 1, automationRules: 3 };
      expect(factsOf({ ...kept, label: 'Plan' }, 'products.organization-custom-field-unification-completed')).toEqual(kept);
      expect(factsOf({ tickets: 4, topicRules: 1 }, 'products.custom-field-archived')).toEqual({});
    });

    it('keeps the key of an adoption by a product', () => {
      expect(factsOf({ productId: 'p-1', ...payload }, 'products.custom-field-adopted')).toEqual({ productId: 'p-1', fieldId: FIELD, key: 'plan' });
    });

    it.each([['products.custom-field-added'], ['ticketing.ticket-custom-fields-changed'], [undefined]])('drops the key outside those events (%s)', (eventType) => {
      expect(factsOf(payload, eventType)).toEqual({ fieldId: FIELD });
    });
  });

  it('shows what was frozen and what was corrected of a person (ADR-0191 §8), never the values, and only on its own events', () => {
    const requestId = '019a0000-0000-7000-8000-0000000000a1';
    const frozen = { requestId, contacts: 1, tickets: 4, goingOn: 1 };
    expect(factsOf(frozen, 'privacy.request-frozen')).toEqual(frozen);
    const corrected = { requestId, fields: ['NAME', 'EMAIL'], tickets: 2 };
    expect(factsOf(corrected, 'privacy.request-corrected')).toEqual(corrected);
    expect(factsOf({ requestId, fields: ['NAME', 'jane@example.test'] }, 'privacy.request-corrected')).toEqual({ requestId });
    expect(factsOf({ requestId, fields: 'Jane Doe' }, 'privacy.request-corrected')).toEqual({ requestId });
    expect(factsOf(corrected, 'privacy.request-frozen')).toEqual({ requestId, tickets: 2 });
    expect(factsOf(frozen, 'ticketing.ticket-opened')).toEqual({ requestId });
  });

  it('shows where the copies of a person were erased outside (ADR-0191 §7), and how many of the expired tickets, only on its own events', () => {
    const outside = { requestId: '019a0000-0000-7000-8000-0000000000a1', destination: 'LINEAR' };
    expect(factsOf(outside, 'privacy.request-external-copies-erased')).toEqual(outside);
    const expired = { destination: 'SLACK', reason: 'DISCONNECTED', copies: 3 };
    for (const type of ['privacy.expired-copies-retried', 'privacy.expired-copies-erased']) expect(factsOf({ ...expired, place: '#support' }, type)).toEqual(expired);
    expect(factsOf(expired, 'ticketing.ticket-opened')).toEqual({ reason: 'DISCONNECTED' });
  });

  it('shows how long data is kept and how many tickets that reached (ADR-0191 §6), only on its own events', () => {
    const periods = { ticketMonths: 24, auditMonths: 36, tickets: 7 };
    expect(factsOf(periods, 'privacy.retention-configured')).toEqual(periods);
    const ofProduct = { productId: '019a0000-0000-7000-8000-0000000000a1', ticketMonths: null };
    expect(factsOf(ofProduct, 'privacy.product-retention-configured')).toEqual(ofProduct);
    expect(factsOf({ kind: 'AUDIT', deleted: 900 }, 'privacy.retention-applied')).toEqual({ kind: 'AUDIT', deleted: 900 });
    expect(factsOf({ deleted: 900 }, 'ticketing.ticket-opened')).toEqual({});
    expect(factsOf(periods, 'ticketing.ticket-opened')).toEqual({});
  });

  // ADR-0153 §5, §7: the trail shows who may reply from an MCP client: the product's switch, the delegation, the client's `reply` flag and the hourly limit.
  describe('the MCP action facts (ADR-0153: the reply switches, the delegation and the limit, each only on its own event)', () => {
    const PRODUCT = '00000000-0000-7000-8000-0000000000b1';

    it('keeps the reply switch of a product', () => {
      expect(factsOf({ productId: PRODUCT, reply: true }, 'products.mcp-actions-configured')).toEqual({ productId: PRODUCT, reply: true });
    });

    it('keeps the four action groups of a product next to reply (ADR-0156 §8), only as booleans', () => {
      expect(factsOf({ productId: PRODUCT, reply: false, editTicket: true, internalNote: false, escalate: true, linearIssue: false }, 'products.mcp-actions-configured')).toEqual({ productId: PRODUCT, reply: false, editTicket: true, internalNote: false, escalate: true, linearIssue: false });
      expect(factsOf({ productId: PRODUCT, editTicket: 'Jane wrote' }, 'products.mcp-actions-configured')).toEqual({ productId: PRODUCT });
    });

    it('keeps the four action groups of each enabled client (ADR-0156 §8), and drops the list when one is not a boolean', () => {
      expect(factsOf({ clients: [{ client: 'claude', reply: true, editTicket: true, internalNote: false, escalate: true, linearIssue: false, note: 'x' }] }, 'installation.mcp-clients-configured')).toEqual({
        clients: [{ client: 'claude', reply: true, editTicket: true, internalNote: false, escalate: true, linearIssue: false }],
      });
      expect(factsOf({ clients: [{ client: 'claude', linearIssue: 'yes' }] }, 'installation.mcp-clients-configured')).toEqual({});
    });

    it('keeps the action limit per hour, a whole number, only on its own event (ADR-0156 §10)', () => {
      expect(factsOf({ perHour: 60 }, 'installation.mcp-action-limit-configured')).toEqual({ perHour: 60 });
      expect(factsOf({ perHour: 'Jane wrote' }, 'installation.mcp-action-limit-configured')).toEqual({});
      expect(factsOf({ perHour: 2.5 }, 'installation.mcp-action-limit-configured')).toEqual({});
      expect(factsOf({ perHour: 60 }, 'installation.settings-changed')).toEqual({});
    });

    it('keeps whether product administrators may configure the MCP actions', () => {
      expect(factsOf({ productAdminsMayConfigure: true }, 'installation.mcp-actions-delegation-configured')).toEqual({ productAdminsMayConfigure: true });
    });

    it('keeps the reply limit per hour, a number', () => {
      expect(factsOf({ perHour: 20 }, 'installation.mcp-reply-limit-configured')).toEqual({ perHour: 20 });
      expect(factsOf({ perHour: 'Jane wrote' }, 'installation.mcp-reply-limit-configured')).toEqual({});
    });

    it('keeps the reply flag of each enabled client next to its content flags, and drops the list when it is not a boolean', () => {
      expect(factsOf({ clients: [{ client: 'claude', conversation: true, reply: true, note: 'x' }, { client: 'slackbot', reply: false }] }, 'installation.mcp-clients-configured')).toEqual({
        clients: [{ client: 'claude', conversation: true, reply: true }, { client: 'slackbot', reply: false }],
      });
      expect(factsOf({ clients: [{ client: 'claude', reply: 'yes' }] }, 'installation.mcp-clients-configured')).toEqual({});
    });

    it.each([
      ['products.mcp-actions-configured'],
      ['installation.mcp-actions-delegation-configured'],
      ['installation.mcp-reply-limit-configured'],
      ['products.mcp-content-configured'],
      ['installation.mcp-content-delegation-configured'],
      ['installation.settings-changed'],
      [undefined],
    ])('opens each key only on its own event (%s)', (eventType) => {
      const expected: Record<string, unknown> = { productId: PRODUCT };
      if (eventType === 'products.mcp-actions-configured') expected['reply'] = true;
      if (eventType === 'installation.mcp-actions-delegation-configured' || eventType === 'installation.mcp-content-delegation-configured') expected['productAdminsMayConfigure'] = true;
      if (eventType === 'installation.mcp-reply-limit-configured') expected['perHour'] = 20;
      expect(factsOf({ productId: PRODUCT, reply: true, productAdminsMayConfigure: true, perHour: 20 }, eventType)).toEqual(expected);
    });
  });

  // Product owner decision 2026-11-25 (ADR-0104 §7): the trail shows which kinds of ticket content were turned on or off, as flags and the client id only.
  describe('the MCP content facts (ADR-0104 §7: flags and the client id, each only on its own event)', () => {
    const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
    const FLAGS = { conversation: true, internalNotes: false, escalationDialogue: false, ticketData: true, attachments: true };

    it('keeps the five flags of a product\'s MCP content switches', () => {
      expect(factsOf({ productId: PRODUCT, ...FLAGS }, 'products.mcp-content-configured')).toEqual({ productId: PRODUCT, ...FLAGS });
    });

    it('keeps whether product administrators may configure the MCP content', () => {
      expect(factsOf({ productAdminsMayConfigure: true }, 'installation.mcp-content-delegation-configured')).toEqual({ productAdminsMayConfigure: true });
    });

    it('keeps each enabled client with its five flags, and nothing else of an entry', () => {
      const payload = { clients: [{ client: 'claude', ...FLAGS, note: 'Jane wrote' }, { client: 'slackbot', conversation: false }] };
      expect(factsOf(payload, 'installation.mcp-clients-configured')).toEqual({ clients: [{ client: 'claude', ...FLAGS }, { client: 'slackbot', conversation: false }] });
    });

    it('keeps the hyphenated client id of mcp-remote (ADR-0133)', () => {
      expect(factsOf({ clients: [{ client: 'mcp-remote', ...FLAGS }] }, 'installation.mcp-clients-configured')).toEqual({ clients: [{ client: 'mcp-remote', ...FLAGS }] });
    });

    it('keeps an empty list of clients: every client was disabled', () => {
      expect(factsOf({ clients: [] }, 'installation.mcp-clients-configured')).toEqual({ clients: [] });
    });

    it.each([
      ['an e-mail-like client', [{ client: 'jane@example.test', conversation: true }]],
      ['a client that is not an id', [{ client: 'Jane Doe', conversation: true }]],
      ['an entry without a client', [{ conversation: true }]],
      ['a flag that is not a boolean', [{ client: 'claude', conversation: 'yes' }]],
      ['an entry that is not an object', ['claude']],
      ['a plain string instead of a list', 'claude'],
    ])('drops the whole list of clients when it holds %s', (_, clients) => {
      expect(factsOf({ clients }, 'installation.mcp-clients-configured')).toEqual({});
    });

    it.each([
      ['products.mcp-content-configured'],
      ['installation.mcp-content-delegation-configured'],
      ['installation.mcp-clients-configured'],
      ['installation.settings-changed'],
      ['products.mcp-content-configured-v2'],
      ['mcp.grant-issued'],
      [undefined],
    ])('opens each key only on its own event (%s)', (eventType) => {
      const payload = { productId: PRODUCT, ...FLAGS, productAdminsMayConfigure: true, clients: [{ client: 'claude', ...FLAGS }] };
      const expected: Record<string, unknown> = { productId: PRODUCT };
      if (eventType === 'products.mcp-content-configured') Object.assign(expected, FLAGS);
      if (eventType === 'installation.mcp-content-delegation-configured') expected['productAdminsMayConfigure'] = true;
      if (eventType === 'installation.mcp-clients-configured') expected['clients'] = [{ client: 'claude', ...FLAGS }];
      expect(factsOf(payload, eventType)).toEqual(expected);
    });

    // The flags are booleans: a text, a number or null under one of them on its own event (a broken payload) never enters the trail.
    it.each([
      ['a text', 'Jane wrote'],
      ['a number', 1],
      ['null', null],
    ])('drops a content flag that holds %s, keeping the flags that are booleans', (_, value) => {
      expect(factsOf({ productId: PRODUCT, ...FLAGS, conversation: value }, 'products.mcp-content-configured')).toEqual({ productId: PRODUCT, internalNotes: false, escalationDialogue: false, ticketData: true, attachments: true });
      expect(factsOf({ productAdminsMayConfigure: value }, 'installation.mcp-content-delegation-configured')).toEqual({});
    });
  });

  it('drops nested values: a summary has facts, not documents', () => {
    expect(factsOf({ id: 'x', nested: { a: 1 }, list: [1, 2], from: { a: 1 } })).toEqual({ id: 'x' });
  });

  it.each(['contextId', 'tokenId', 'sampleId', 'externalTicketId'])(
    'keeps %s: it is an id, whatever words its name contains (no substring over-match)',
    (key) => {
      expect(factsOf({ [key]: 'a-1' })).toEqual({ [key]: 'a-1' });
    },
  );

  it.each([
    'email', 'Email', 'customeremail', 'e_mail', 'contact_phone', 'fullname', 'contactName', 'body', 'subject', 'text', 'notes',
    'accessToken', 'password', 'ticket_id', 'contextid', 'x', 'label', 'escalated', 'closedAt', '__proto__', 'constructor',
  ])('drops %s: it is not on the allowlist, however it is spelled (no substring under-match)', (key) => {
    const payload = JSON.parse(`{"ticketId":"t-1","${key}":"canary-value"}`) as Record<string, unknown>;
    expect(factsOf(payload)).toEqual({ ticketId: 't-1' });
  });

  it('drops a value that looks like an e-mail address even under an allowed key', () => {
    expect(factsOf({ ticketId: 't-1', from: 'canary@example.test', to: 'SOLVED' })).toEqual({ ticketId: 't-1', to: 'SOLVED' });
  });

  it('drops non-finite numbers and undefined', () => {
    expect(factsOf({ count: Number.NaN, from: undefined, to: 'X', id: Infinity, ticketId: 1 })).toEqual({ to: 'X', ticketId: 1 });
  });
});
