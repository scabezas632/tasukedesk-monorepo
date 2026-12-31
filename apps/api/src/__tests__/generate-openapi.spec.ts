import { describe, expect, it } from 'vitest';
import { generateOpenApi } from '../generate-openapi.js';

// Each case builds the whole application to read its document: about a second alone, more than the 5 s default on a loaded machine.
/** The PUT bodies of the look: the widget's, the brand's and the public pages' (ADR-0163). */
const APPEARANCE_BODY = { name: 'WidgetAppearanceOptions', options: ['colors', 'font', 'logo', 'radius', 'seal', 'tasu', 'theme', 'variant'] };
const BRAND_BODY = { name: 'BrandOptions', options: ['colors', 'logo', 'radius', 'tasuCategory'] };
const PAGES_BODY = { name: 'PublicPageOptions', options: ['background', 'colors', 'header', 'logo', 'radius', 'rating', 'texts', 'theme'] };

describe('generateOpenApi', { timeout: 60_000 }, () => {
  it('documents the health endpoint with the HealthStatus component, without infrastructure', async () => {
    const document = JSON.parse(await generateOpenApi()) as {
      paths: Record<string, { get: { responses: Record<string, { content: Record<string, { schema: unknown }> }> } }>;
      components: { schemas: Record<string, unknown> };
    };
    expect(document.paths['/v1/health']?.get.responses['200']?.content['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/HealthStatus',
    });
    expect(document.components.schemas).toHaveProperty('HealthStatus');
  });

  it('documents the readiness endpoint with its 503 problem response', async () => {
    const document = JSON.parse(await generateOpenApi()) as {
      paths: Record<string, { get: { operationId: string; responses: Record<string, { content: Record<string, { schema: unknown }> }> } }>;
      components: { schemas: Record<string, unknown> };
    };
    const ready = document.paths['/v1/health/ready']?.get;
    expect(ready?.operationId).toBe('readinessReady');
    expect(ready?.responses['200']?.content['application/json']?.schema).toEqual({ $ref: '#/components/schemas/ReadinessStatus' });
    expect(Object.keys(ready?.responses['503']?.content ?? {})).toEqual(['application/problem+json']);
    expect(document.components.schemas).toHaveProperty('ReadinessStatus');
  });

  // ADR-0060 §8.6: the SLA policy of the clocks is for agents: the detail of a ticket and the escalations carry it, a list row and every customer shape never do.
  it('documents the SLA policy in the agent detail and the escalations only, never in a list row or a customer or widget shape', async () => {
    const document = JSON.parse(await generateOpenApi()) as { components: { schemas: Record<string, { properties?: Record<string, unknown> }> } };
    const schemas = document.components.schemas;
    expect(Object.keys(schemas['TicketSlaDetail']?.properties ?? {})).toEqual(expect.arrayContaining(['policyId', 'policyName', 'policyDeleted']));
    expect(JSON.stringify(schemas['AgentTicketView'])).toContain('#/components/schemas/TicketSlaDetail');
    expect(Object.keys(schemas['EscalationSla']?.properties ?? {})).toEqual(expect.arrayContaining(['policyId', 'policyName', 'policyDeleted']));
    for (const name of ['TicketSla', 'TicketListItem', 'CustomerTicketView', 'CustomerTicketList', 'CustomerTicketListItem']) {
      expect(schemas[name], name).toBeDefined();
      expect(JSON.stringify(schemas[name]), name).not.toMatch(/policy|TicketSlaDetail/i);
    }
  });

  // ADR-0107 §17, §22 (R3-002): the options schema is a zod pipe with a transform, so the PUT bodies must be documented by its INPUT side, as the options
  // object; the 422 is the validation problem only. ADR-0119: contrast is never a 422 (the two contrast problems are gone); the
  // views carry it as warnings.
  it.each([
    ['/v1/products/{productId}/widget-appearance', 'ProductWidgetAppearance', ['contrastWarnings'], APPEARANCE_BODY],
    ['/v1/product-groups/{groupId}/widget-appearance', 'ProductGroupWidgetAppearance', ['contrastWarnings'], APPEARANCE_BODY],
    ['/v1/installation/widget-appearance', 'OrganizationWidgetAppearance', ['contrastWarnings', 'productContrastWarnings'], APPEARANCE_BODY],
    ['/v1/products/{productId}/brand', 'ProductBrand', ['contrastWarnings'], BRAND_BODY],
    ['/v1/installation/brand', 'OrganizationBrand', ['contrastWarnings', 'productContrastWarnings'], BRAND_BODY],
    ['/v1/products/{productId}/public-pages', 'ProductPublicPages', ['contrastWarnings'], PAGES_BODY],
    ['/v1/installation/public-pages', 'OrganizationPublicPages', ['contrastWarnings'], PAGES_BODY],
  ])('documents the widget appearance at %s: the options object as the PUT body, the named view with its contrast warnings, and the validation problem as its 422', async (path, view, warnings, body) => {
    type Media = Record<string, { schema: { $ref?: string; anyOf?: Array<{ $ref: string }> } }>;
    const document = JSON.parse(await generateOpenApi()) as {
      paths: Record<string, Record<'get' | 'put', { requestBody?: { content: Media }; responses: Record<string, { content?: Media }> }>>;
      components: { schemas: Record<string, { type?: string; properties?: Record<string, unknown>; required?: string[] }> };
    };
    const operations = document.paths[path];
    expect(operations?.put.requestBody?.content['application/json']?.schema).toEqual({ $ref: `#/components/schemas/${body.name}` });
    const options = document.components.schemas[body.name];
    expect(options?.type).toBe('object');
    expect(Object.keys(options?.properties ?? {}).sort()).toEqual(body.options);
    expect(options?.required ?? []).toEqual([]);
    for (const method of ['get', 'put'] as const) expect(operations?.[method].responses['200']?.content?.['application/json']?.schema).toEqual({ $ref: `#/components/schemas/${view}` });
    expect(operations?.put.responses['422']?.content?.['application/problem+json']?.schema).toEqual({ $ref: '#/components/schemas/ValidationProblemDetails' });
    expect(document.components.schemas[view]?.required).toEqual(expect.arrayContaining(warnings));
    expect(document.components.schemas['WidgetContrastWarning']).toBeDefined();
    expect(document.components.schemas['WidgetAppearanceContrastProblem']).toBeUndefined();
    expect(document.components.schemas['WidgetAppearanceBreaksProductsProblem']).toBeUndefined();
  });

  // ADR-0016: inside /v1 the API only grows (oasdiff checks it against the base commit in CI). What the ticket operations promise is pinned here.
  describe('the ticket operations (ADR-0016, ADR-0013)', () => {
    interface Operation {
      operationId: string;
      requestBody?: { content: Record<string, { schema: { $ref: string } }> };
      responses: Record<string, { content: Record<string, { schema: { $ref?: string } }> }>;
    }
    const documentOf = async () =>
      JSON.parse(await generateOpenApi()) as {
        paths: Record<string, Record<string, Operation>>;
        components: { schemas: Record<string, { additionalProperties?: boolean; oneOf?: Array<{ $ref: string }> }> };
      };
    const media = (operation: Operation, status: string): string[] => Object.keys(operation.responses[status]?.content ?? {});

    it.each([
      // ADR-0111: a customer's first message may carry their uploads (404, 409 and 413 of the files)
      ['/v1/tickets', 'post', 'ticketsOpen', ['200', '201'], ['401', '403', '404', '409', '413', '422', '500', '503']],
      ['/v1/tickets', 'get', 'ticketsList', ['200'], ['401', '403', '422', '500']],
      // ADR-0035 section 6: "my tickets" is the customer's own route, so the contract of GET /v1/tickets does not change (ADR-0016): a new path, additive inside /v1
      ['/v1/me/tickets', 'get', 'myTicketsList', ['200'], ['401', '403', '422', '500', '503']], // 403: ORIGIN_NOT_ALLOWED (ADR-0044)
      // ADR-0116 §9: a customer of a group's widget has no product to take the topics of: 422 TOPICS_REQUIRE_PRODUCT_KEY
      ['/v1/me/topics', 'get', 'myTopicsList', ['200'], ['401', '403', '422', '500', '503']],
      // ADR-0111 §1, §3: the customer's upload, with the rate limit per contact (429) and a configured antivirus that cannot answer (503)
      ['/v1/me/attachments', 'post', 'myAttachmentsUpload', ['201'], ['400', '401', '403', '413', '415', '422', '429', '500', '503']],
      // ADR-0162 §3: what the widget checks before it uploads: the limits and types of this installation
      ['/v1/me/attachments/rules', 'get', 'myAttachmentsRules', ['200'], ['401', '403', '500', '503']],
      // ADR-0116 §9: the aliases of a group's widget; 401 for a product's widget, 403 for a page outside the group's origins, 503 for a key set that cannot be fetched
      ['/v1/me/aliases', 'get', 'myAliasesList', ['200'], ['401', '403', '500', '503']],
      ['/v1/tickets/{id}', 'get', 'ticketsGet', ['200'], ['401', '403', '404', '500', '503']], // 403: ORIGIN_NOT_ALLOWED (ADR-0044)
      ['/v1/tickets/{id}/messages', 'post', 'ticketsAddMessage', ['201'], ['401', '403', '404', '409', '413', '422', '500', '503']],
      ['/v1/tickets/{id}/notes', 'post', 'ticketsAddNote', ['201'], ['401', '403', '404', '409', '413', '422', '500']], // 413: the files of the note together (ADR-0049)
      // ADR-0035 section 5: 201 when the split made the ticket, 200 when the message had been split before (a new path: additive inside /v1)
      ['/v1/tickets/{id}/messages/{messageId}/split', 'post', 'ticketsSplit', ['200', '201'], ['401', '403', '404', '409', '422', '500']],
      // ADR-0110 §2: an internal request opens a ticket in another product (201 TicketOpened); 422 for a target or topic that is not available.
      ['/v1/tickets/{id}/internal-requests', 'post', 'internalRequestsOpen', ['201'], ['401', '403', '404', '409', '422', '500']],
      // ADR-0110 §4, §5: the dependencies of a ticket, the interlocutor's message to the other product (403 for anybody else) and where a dependent ticket was born.
      ['/v1/tickets/{id}/dependencies', 'get', 'internalRequestsDependencies', ['200'], ['401', '403', '404', '500']],
      ['/v1/tickets/{id}/dependencies/{dependentTicketId}/messages', 'post', 'internalRequestsReply', ['201'], ['401', '403', '404', '409', '422', '500']],
      ['/v1/tickets/{id}/dependency-origin', 'get', 'internalRequestsDependencyOrigin', ['200'], ['401', '403', '404', '500']],
      ['/v1/tickets/{id}/assignee', 'put', 'ticketsAssign', ['200'], ['401', '403', '404', '409', '422', '500']],
      ['/v1/tickets/{id}/transitions', 'post', 'ticketsTransition', ['200'], ['401', '403', '404', '409', '422', '500']],
      ['/v1/tickets/{id}/discard', 'post', 'ticketsDiscard', ['200'], ['401', '403', '404', '409', '422', '500']],
      ['/v1/tickets/{id}/restore', 'post', 'ticketsRestore', ['200'], ['401', '403', '404', '409', '422', '500']], // 422: the id in the path is validated, as it is on discard
    ])('documents %s %s as %s, with its successes as JSON and every failure as a problem', async (path, method, operationId, successes, failures) => {
      const operation = (await documentOf()).paths[path]?.[method] as Operation;
      expect(operation.operationId).toBe(operationId);
      for (const status of successes) expect(media(operation, status), `${status}`).toEqual(['application/json']);
      for (const status of failures) expect(media(operation, status), `${status}`).toEqual(['application/problem+json']);
      // And nothing else is promised: a status that cannot happen is not documented. A 503 is a customer's key set that cannot be fetched (their routes) or an unreachable
      // provider (the exchange); a store that fails is a 500, so the routes only agents reach do not declare it.
      expect(Object.keys(operation.responses).filter((status) => !successes.includes(status)).sort()).toEqual([...failures].sort());
    });

    // A client generated from the document must be able to ask for a page and to narrow it: the filters are query parameters of the operation.
    it('documents the filters and the page of the list as query parameters, all of them optional', async () => {
      const { paths } = await documentOf();
      const operation = paths['/v1/tickets']?.['get'] as unknown as { parameters: Array<{ in: string; name: string; required?: boolean }> };
      expect(operation.parameters.filter((p) => p.in === 'query').map((p) => [p.name, p.required ?? false]).sort()).toEqual(
        [['assignee', false], ['breached', false], ['bulletinId', false], ['companyId', false], ['companyTagId', false], ['contactId', false], ['createdFrom', false], ['createdTo', false], ['cursor', false], ['customField', false], ['customFieldColumn', false], ['direction', false], ['discarded', false], ['limit', false], ['number', false], ['ownerTeamId', false], ['priority', false], ['productId', false], ['slaAtRisk', false], ['slaAtRiskOnly', false], ['solvedFrom', false], ['solvedTo', false], ['sort', false], ['sortCustomFieldId', false], ['source', false], ['statusCategory', false], ['statusId', false], ['syncRole', false], ['tagId', false], ['topicId', false], ['topicScope', false], ['zendeskNumber', false]],
      );
    });

    // ADR-0064 §5: the counts of the board take the list's filters (no page, no single status), the product required, and answer the named TicketStatusCounts.
    it('documents the counts by status with the filters of the list, the product required, and a named response', async () => {
      const { paths, components } = await documentOf();
      const operation = paths['/v1/tickets/status-counts']?.['get'] as unknown as { parameters: Array<{ in: string; name: string; required?: boolean }>; responses: Record<string, { content: Record<string, { schema: { $ref?: string } }> }> };
      expect(operation.parameters.filter((p) => p.in === 'query').map((p) => [p.name, p.required ?? false]).sort()).toEqual(
        [['assignee', false], ['breached', false], ['bulletinId', false], ['companyId', false], ['companyTagId', false], ['contactId', false], ['createdFrom', false], ['createdTo', false], ['customField', false], ['discarded', false], ['number', false], ['ownerTeamId', false], ['priority', false], ['productId', true], ['slaAtRisk', false], ['slaAtRiskOnly', false], ['solvedFrom', false], ['solvedTo', false], ['source', false], ['statusCategory', false], ['statusIds', false], ['syncRole', false], ['tagId', false], ['topicId', false], ['topicScope', false], ['zendeskNumber', false]],
      );
      expect(operation.responses['200']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/TicketStatusCounts');
      expect(components.schemas['TicketStatusCount']).toMatchObject({ required: ['statusId', 'count', 'capped'] });
    });

    // ADR-0035 section 6 and ADR-0016: the agents' list keeps the response it had (TicketList, items and nextCursor, no oneOf and no `viewer`): the customer has a route of its own.
    it('keeps the response of GET /v1/tickets as the agents\' TicketList, and gives the customer CustomerTicketList on GET /v1/me/tickets', async () => {
      const { paths, components } = await documentOf();
      expect(paths['/v1/tickets']?.['get']?.responses['200']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/TicketList');
      expect(components.schemas['TicketList']).toMatchObject({ required: ['items', 'nextCursor'] });
      expect(components.schemas).not.toHaveProperty('TicketListResponse');
      expect(Object.values(components.schemas).some((schema) => 'oneOf' in schema && JSON.stringify(schema).includes('TicketList'))).toBe(false);
      expect(paths['/v1/me/tickets']?.['get']?.responses['200']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/CustomerTicketList');
      expect(components.schemas['CustomerTicketList']).toMatchObject({ required: ['items', 'nextCursor'] });
      expect(Object.keys((components.schemas['CustomerTicketListItem'] as unknown as { properties: object }).properties).sort()).toEqual(['aliasLabel', 'createdAt', 'id', 'number', 'origin', 'solvedAt', 'statusCategory', 'subject']); // what a customer reads of a ticket (ADR-0043, ADR-0107 §15, the alias label of ADR-0116 §8): nothing more
    });

    // The customer's list is asked for a page and nothing else: the filters are the agents' and are not parameters of this route.
    it('documents only the page of "my tickets" as query parameters', async () => {
      const { paths } = await documentOf();
      const operation = paths['/v1/me/tickets']?.['get'] as unknown as { parameters: Array<{ in: string; name: string; required?: boolean }> };
      expect(operation.parameters.filter((p) => p.in === 'query').map((p) => [p.name, p.required ?? false]).sort()).toEqual([['cursor', false], ['limit', false]]);
    });

    // ADR-0035: the answer to a customer message names the ticket that received it. Additive inside /v1 (a new required property of a response).
    it('answers a customer message with CustomerMessageCreated: its id and the ticket that received it', async () => {
      const { paths, components } = await documentOf();
      expect(paths['/v1/tickets/{id}/messages']?.['post']?.responses['201']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/CustomerMessageCreated');
      expect(components.schemas['CustomerMessageCreated']).toMatchObject({ type: 'object', required: ['id', 'ticketId'], properties: { id: { type: 'string' }, ticketId: { type: 'string' } } });
      expect(paths['/v1/tickets/{id}/notes']?.['post']?.responses['201']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/MessageCreated'); // an agent's note: unchanged
    });

    it('names the shapes: the request bodies refuse unknown keys, and a ticket is told as the customer\'s view or the agent\'s', async () => {
      const { paths, components } = await documentOf();
      expect(components.schemas['OpenTicketRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['TicketMessageRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['NoteRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['ReplyRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['AssignTicketRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['TransitionTicketRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['DiscardTicketRequest']?.additionalProperties).toBe(false);
      expect(components.schemas['TicketView']?.oneOf).toEqual([{ $ref: '#/components/schemas/CustomerTicketView' }, { $ref: '#/components/schemas/AgentTicketView' }]);
      expect(paths['/v1/tickets/{id}']?.['get']?.responses['200']?.content['application/json']?.schema.$ref).toBe('#/components/schemas/TicketView');
    });
  });

  // ADR-0016: inside /v1 the API only grows, so the administration of identity is new paths. The agents' routes are the platform admins': they need an agent token, so
  // they promise no 503 (a store that fails is a 500) and every failure is a problem.
  describe('the identity operations (ADR-0016, ADR-0017)', () => {
    interface Operation {
      operationId: string;
      responses: Record<string, { content?: Record<string, { schema: { $ref?: string } }> }>;
    }
    const documentOf = async () => JSON.parse(await generateOpenApi()) as { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, unknown> } };

    // A query or a creation answers JSON (`schema` is its component); a command with nothing to say answers 204 with no body (`schema` is null).
    it.each<[string, string, string, string, string | null, string[]]>([
      ['/v1/agents', 'get', 'agentsList', '200', 'AgentList', ['401', '403', '422', '500']],
      ['/v1/agents/{id}', 'get', 'agentsGet', '200', 'Agent', ['401', '403', '404', '422', '500']],
      // The door counts its callers (docs/07): a 429 with Retry-After, additive (oasdiff: a response added).
      ['/v1/auth/exchange', 'post', 'authExchange', '200', 'AccessToken', ['401', '404', '422', '429', '500', '503']],
      // A new path (ADR-0016): who is calling. 503 only because a customer's product whose key set cannot be fetched is one, as on every route of the customer.
      ['/v1/me', 'get', 'meGet', '200', 'Me', ['401', '403', '500', '503']],
      // SP-17: the panel's bell, new paths (additive inside /v1). Agents only: no 503 (no customer key set is ever asked).
      ['/v1/me/notifications', 'get', 'myNotificationsList', '200', 'AgentNotificationList', ['401', '403', '422', '500']],
      ['/v1/me/notifications/unread-count', 'get', 'myNotificationsUnreadCount', '200', 'UnreadNotificationCount', ['401', '403', '500']],
      ['/v1/me/notifications/{id}/read', 'post', 'myNotificationsMarkRead', '204', null, ['401', '403', '404', '422', '500']],
      ['/v1/me/notifications/read-all', 'post', 'myNotificationsMarkAllRead', '204', null, ['401', '403', '500']],
      ['/v1/agents', 'post', 'agentsRegister', '201', 'AgentCreated', ['401', '403', '422', '500']],
      ['/v1/agents/{id}/identities', 'post', 'agentsLinkIdentity', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/roles/{productId}', 'put', 'agentsGrantRole', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/roles/{productId}', 'delete', 'agentsRevokeRole', '204', null, ['401', '403', '404', '409', '422', '500']],
      // ADR-0170 §9: a role in Dojo, granted apart from the one in Desk.
      ['/v1/agents/{id}/knowledge-roles/{productId}', 'put', 'agentsGrantKnowledgeRole', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/knowledge-roles/{productId}', 'delete', 'agentsRevokeKnowledgeRole', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/knowledge/products', 'get', 'knowledgeProductsList', '200', 'KnowledgeProductList', ['401', '403', '500']],
      ['/v1/agents/{id}/platform-admin', 'put', 'agentsMarkPlatformAdmin', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/platform-admin', 'delete', 'agentsUnmarkPlatformAdmin', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/deactivation', 'post', 'agentsDeactivate', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/agents/{id}/reactivation', 'post', 'agentsReactivate', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/api-keys', 'get', 'apiKeysList', '200', 'ApiKeyList', ['401', '403', '422', '500']],
      ['/v1/api-keys', 'post', 'apiKeysCreate', '201', 'ApiKeyCreated', ['401', '403', '422', '500']],
      ['/v1/api-keys/{id}/revocation', 'post', 'apiKeysRevoke', '204', null, ['401', '403', '404', '409', '422', '500']],
    ])('documents %s %s as %s: it answers %s (%s) and promises exactly the failures %j, all of them problems', async (path, method, operationId, status, schema, failures) => {
      const { paths, components } = await documentOf();
      const operation = paths[path]?.[method] as Operation;
      expect(operation.operationId).toBe(operationId);
      if (schema === null) expect(operation.responses[status]?.content).toBeUndefined();
      else {
        expect(operation.responses[status]?.content?.['application/json']?.schema.$ref).toBe(`#/components/schemas/${schema}`);
        expect(components.schemas).toHaveProperty(schema);
      }
      expect(Object.keys(operation.responses).filter((s) => s !== status).sort()).toEqual([...failures].sort());
      for (const failure of failures) expect(Object.keys(operation.responses[failure]?.content ?? {}), failure).toEqual(['application/problem+json']);
    });

    // The bodies refuse what they do not declare: the platform mark cannot ride along when an agent is registered (ADR-0017).
    it('names the request bodies and refuses unknown keys in them', async () => {
      const { components } = await documentOf();
      for (const name of ['RegisterAgentRequest', 'LinkIdentityRequest', 'GrantProductRoleRequest', 'CreateApiKeyRequest']) expect((components.schemas[name] as { additionalProperties?: boolean }).additionalProperties, name).toBe(false);
      const registering = components.schemas['RegisterAgentRequest'] as { properties: Record<string, unknown> };
      expect(Object.keys(registering.properties).sort()).toEqual(['displayName', 'email']);
    });

    it('documents the filter and the page of the list as query parameters, all of them optional', async () => {
      const operation = (await documentOf()).paths['/v1/agents']?.['get'] as unknown as { parameters: Array<{ in: string; name: string; required?: boolean }> };
      expect(operation.parameters.filter((p) => p.in === 'query').map((p) => [p.name, p.required ?? false]).sort()).toEqual([['application', false], ['cursor', false], ['limit', false], ['productId', false]]);
    });

    // Golden rule 10: the plaintext key is in ONE response (the 201 of the creation), and what a key is, as listed, has no secret, no hash and no plaintext.
    it('declares the plaintext key only in the answer of the creation, never cached, and no secret in what a key is', async () => {
      const { paths, components } = await documentOf();
      expect(Object.keys((components.schemas['ApiKey'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['createdAt', 'createdBy', 'id', 'label', 'lastUsedAt', 'prefix', 'productId', 'revokedAt', 'scopes']);
      expect(Object.keys((components.schemas['ApiKeyCreated'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['id', 'key']);
      const referencing = Object.entries(paths).flatMap(([path, item]) => Object.entries(item).filter(([, operation]) => JSON.stringify(operation).includes('ApiKeyCreated')).map(([method]) => `${method} ${path}`));
      expect(referencing).toEqual(['post /v1/api-keys']);
    });

    // RFC 6585 / RFC 9110: the 429 of the token exchange says when to come back, and the document says that it does.
    it('documents the Retry-After header of the 429 of the token exchange, in whole seconds', async () => {
      const operation = (await documentOf()).paths['/v1/auth/exchange']?.['post'] as unknown as { responses: Record<string, { headers?: Record<string, { schema: unknown }> }> };
      expect(operation.responses['429']?.headers?.['Retry-After']?.schema).toEqual({ type: 'integer', minimum: 1 });
    });

    // A discriminated answer is fine on a NEW route (nothing existing is wrapped, ADR-0016): the agent's and the customer's are told apart by `kind`, and neither has an e-mail.
    it('tells who is calling by kind, with a component for each, and no e-mail in either', async () => {
      const { components } = await documentOf();
      // ADR-0116 §9: a customer of a group's widget is a third shape, with the group of their token in place of a product.
      expect((components.schemas['Me'] as { oneOf: unknown[]; discriminator?: unknown }).oneOf).toEqual([{ $ref: '#/components/schemas/AgentMe' }, { $ref: '#/components/schemas/ContactMe' }, { $ref: '#/components/schemas/GroupContactMe' }]);
      expect(Object.keys((components.schemas['AgentMe'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['active', 'avatar', 'bulletinPublisher', 'displayName', 'id', 'kind', 'knowledgeMemberships', 'memberships', 'platformAdmin', 'preferences', 'privacyOfficer', 'teamIds', 'tenant']); // ADR-0102 §8: avatar, preferences
      // Q7 (ADR-0030): the organization of an agent, never of a customer; ADR-0185 §3: with the Tasu its panel wears.
      expect(Object.keys((components.schemas['MeTenant'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['id', 'name', 'slug', 'tasuCategory']);
      expect(Object.keys((components.schemas['ContactMe'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['displayName', 'id', 'kind', 'productId']);
      expect(Object.keys((components.schemas['GroupContactMe'] as { properties: Record<string, unknown> }).properties).sort()).toEqual(['displayName', 'groupId', 'id', 'kind']);
    });

    it('never declares the e-mail or the subject at a provider in what an agent is', async () => {
      const agent = (await documentOf()).components.schemas['Agent'] as { properties: Record<string, unknown> };
      expect(Object.keys(agent.properties).sort()).toEqual(['active', 'avatar', 'bulletinPublisher', 'displayName', 'id', 'identities', 'invitation', 'knowledgeMemberships', 'memberships', 'platformAdmin', 'privacyOfficer']);
    });
  });

  // ADR-0016: inside /v1 the API only grows, so the administration of the configuration is new paths. Its routes are the agents': they need an agent token, so they promise no
  // 503 (a store that fails is a 500) and every failure is a problem. A command with nothing to say answers 204 with no body (`schema` is null).
  describe('the configuration operations (ADR-0016, ADR-0017)', () => {
    interface Operation {
      operationId: string;
      responses: Record<string, { content?: Record<string, { schema: { $ref?: string } }> }>;
    }
    const documentOf = async () => JSON.parse(await generateOpenApi()) as { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, { additionalProperties?: boolean }> } };

    it.each<[string, string, string, string, string | null, string[]]>([
      ['/v1/products', 'post', 'productsCreate', '201', 'ProductCreated', ['401', '403', '409', '422', '500']],
      ['/v1/products', 'get', 'productsList', '200', 'ProductList', ['401', '403', '422', '500']],
      ['/v1/products/{productId}', 'get', 'productsGet', '200', 'Product', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/name', 'put', 'productsRename', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/customer-identity', 'put', 'productsConfigureIdentity', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/teams', 'post', 'teamsCreate', '201', 'TeamCreated', ['401', '403', '409', '422', '500']],
      ['/v1/products/{productId}/teams', 'get', 'teamsList', '200', 'TeamList', ['401', '403', '422', '500']],
      ['/v1/teams/{teamId}', 'get', 'teamsGet', '200', 'Team', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/statuses', 'get', 'statusesRead', '200', 'StatusCatalog', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/statuses', 'post', 'statusesAdd', '201', 'StatusCreated', ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/statuses/{statusId}/name', 'put', 'statusesRename', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/statuses/{statusId}/archive', 'post', 'statusesArchive', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/default-new-status', 'put', 'statusesSetDefault', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/ticket-migrations/preview', 'get', 'ticketMigrationsPreview', '200', 'TicketMigrationPreview', ['401', '403', '404', '500']],
      ['/v1/products/{productId}/ticket-migrations', 'post', 'ticketMigrationsStart', '202', 'StartedTicketMigration', ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/ticket-migrations/{migrationId}', 'get', 'ticketMigrationsRead', '200', 'TicketMigration', ['401', '403', '404', '500']],
      ['/v1/products/{productId}/workflow-versions', 'get', 'workflowsList', '200', 'WorkflowVersionList', ['401', '403', '422', '500']],
      ['/v1/products/{productId}/workflow-versions/{number}', 'get', 'workflowsRead', '200', 'WorkflowVersion', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/workflow-versions', 'post', 'workflowsPublish', '201', 'WorkflowVersionPublished', ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/topics', 'post', 'topicsAdd', '201', 'TopicCreated', ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/topics', 'get', 'topicsList', '200', 'TopicList', ['401', '403', '422', '500']],
      ['/v1/products/{productId}/aliases', 'get', 'productAliasesList', '200', 'ProductAliasList', ['401', '403', '500']], // ADR-0116 §14, §15
      ['/v1/topics/{topicId}/name', 'put', 'topicsRename', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/topics/{topicId}/archive', 'post', 'topicsArchive', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/topics/{topicId}/restore', 'post', 'topicsRestore', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/topics/{topicId}/parent', 'put', 'topicsMove', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/companies', 'post', 'companiesCreate', '201', 'CompanyCreated', ['401', '403', '409', '422', '500']],
      ['/v1/companies', 'get', 'companiesList', '200', 'CompanyList', ['401', '403', '422', '500']],
      ['/v1/companies/{companyId}', 'get', 'companiesRead', '200', 'Company', ['401', '403', '404', '422', '500']],
      ['/v1/companies/{companyId}/domains', 'post', 'companiesAddDomain', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/contacts/{contactId}/company', 'put', 'contactsLinkCompany', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/teams/{teamId}/members', 'post', 'teamsAddMember', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/teams/{teamId}/members/{agentId}', 'delete', 'teamsRemoveMember', '204', null, ['401', '403', '404', '422', '500']],
      ['/v1/teams/{teamId}/level', 'put', 'teamsChangeLevel', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/teams/{teamId}/name', 'put', 'teamsRename', '204', null, ['401', '403', '404', '409', '422', '500']],
      // ADR-0060: the SLA policies of a product and the policy of each company.
      ['/v1/products/{productId}/sla/policies', 'get', 'slaPoliciesList', '200', 'SlaPolicyList', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/sla/policies', 'post', 'slaPoliciesCreate', '201', 'SlaPolicyCreated', ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/sla/policies/{policyId}', 'put', 'slaPoliciesUpdate', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/sla/policies/{policyId}', 'delete', 'slaPoliciesRemove', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/sla/default-policy', 'put', 'slaPoliciesSetDefault', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/products/{productId}/sla/companies', 'get', 'slaPoliciesCompanies', '200', 'CompanySlaAssignmentList', ['401', '403', '404', '422', '500']],
      ['/v1/products/{productId}/sla/companies/{companyId}', 'put', 'slaPoliciesAssign', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/companies/{companyId}/sla-policies', 'get', 'slaPoliciesOfCompany', '200', 'CompanySlaPolicies', ['401', '403', '404', '422', '500']],
      // ADR-0110 §1, §2: whether a product receives internal requests, and the products an agent may send one to.
      ['/v1/products/{productId}/internal-requests', 'get', 'productsInternalRequests', '200', 'InternalRequestSettings', ['401', '403', '404', '500']],
      ['/v1/products/{productId}/internal-requests', 'put', 'productsConfigureInternalRequests', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/internal-request-targets', 'get', 'internalRequestTargetsList', '200', 'InternalRequestTargetList', ['401', '403', '500']],
      // ADR-0095 section 2: the products a ticket may be moved to.
      ['/v1/ticket-move-targets', 'get', 'ticketMoveTargetsList', '200', 'TicketMoveTargetList', ['401', '403', '422', '500']], // ADR-0116 §13: 422 for a groupId that is not an id
      // ADR-0116 §1, §5, §10: the group routes that only take ids in the path. A path id longer than its bound is 422 VALIDATION_FAILED; any other non-id is 404.
      ['/v1/product-groups/{groupId}', 'get', 'productGroupsGet', '200', 'ProductGroup', ['401', '403', '404', '422', '500']],
      ['/v1/product-groups/{groupId}', 'delete', 'productGroupsDelete', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/product-groups/{groupId}/members/{productId}', 'delete', 'productGroupsRemoveMemberFrom', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/product-groups/{groupId}/aliases/{aliasId}', 'delete', 'productGroupsRemoveAliasOf', '204', null, ['401', '403', '404', '409', '422', '500']],
      ['/v1/product-groups/{groupId}/widget-appearance', 'get', 'productGroupsWidgetAppearance', '200', 'ProductGroupWidgetAppearance', ['401', '403', '404', '422', '500']],
      // ADR-0116 §5, §6 (T16b): the topics of the members for the alias editor, and the group's own logos.
      ['/v1/product-groups/{groupId}/topics', 'get', 'productGroupsTopics', '200', 'ProductGroupTopics', ['401', '403', '404', '422', '500']],
      ['/v1/product-groups/{groupId}/widget-appearance/logos/{theme}', 'put', 'productGroupWidgetLogosUpload', '200', 'ProductGroupWidgetAppearance', ['400', '401', '403', '404', '409', '413', '415', '422', '500']],
      ['/v1/product-groups/{groupId}/widget-appearance/logos/{theme}', 'delete', 'productGroupWidgetLogosRemove', '200', 'ProductGroupWidgetAppearance', ['401', '403', '404', '409', '422', '500']],
      // ADR-0110 §6: the tickets of a product that waited on other products, and for how long.
      ['/v1/products/{productId}/internal-request-metrics', 'get', 'internalRequestMetricsRead', '200', 'InternalRequestMetrics', ['401', '403', '404', '422', '500']],
    ])('documents %s %s as %s: it answers %s (%s) and promises exactly the failures %j, all of them problems', async (path, method, operationId, status, schema, failures) => {
      const { paths, components } = await documentOf();
      const operation = paths[path]?.[method] as Operation;
      expect(operation.operationId).toBe(operationId);
      if (schema === null) expect(operation.responses[status]?.content).toBeUndefined();
      else {
        expect(operation.responses[status]?.content?.['application/json']?.schema.$ref).toBe(`#/components/schemas/${schema}`);
        expect(components.schemas).toHaveProperty(schema);
      }
      expect(Object.keys(operation.responses).filter((s) => s !== status).sort()).toEqual([...failures].sort());
      for (const failure of failures) expect(Object.keys(operation.responses[failure]?.content ?? {}), failure).toEqual(['application/problem+json']);
    });

    it('names the request bodies and refuses unknown keys in them', async () => {
      const { components } = await documentOf();
      for (const name of ['CreateProductRequest', 'ConfigureCustomerIdentityRequest', 'CreateTeamRequest', 'AddTeamMemberRequest', 'ChangeTeamLevelRequest', 'RenameProductRequest', 'RenameTeamRequest', 'AddStatusRequest', 'RenameStatusRequest', 'SetDefaultNewStatusRequest', 'PublishWorkflowVersionRequest', 'AddTopicRequest', 'RenameTopicRequest', 'CreateCompanyRequest', 'AddCompanyDomainRequest', 'LinkContactCompanyRequest', 'CreateSlaPolicyRequest', 'UpdateSlaPolicyRequest', 'SetDefaultSlaPolicyRequest', 'AssignCompanySlaPolicyRequest', 'ConfigureInternalRequestsRequest', 'OpenInternalRequestRequest']) expect(components.schemas[name]?.additionalProperties, name).toBe(false);
    });

    // R3 (ADR-0044): every route under the origin check can answer 403 ORIGIN_NOT_ALLOWED, so the document says so for each.
    it('declares the 403 of the origin check on every customer route', async () => {
      const { paths } = await documentOf();
      const routes: Array<[string, string]> = [['/v1/tickets', 'post'], ['/v1/me/tickets', 'get'], ['/v1/me/topics', 'get'], ['/v1/me/aliases', 'get'], ['/v1/me/bulletins', 'get'], ['/v1/me/bulletins/{bulletinId}/affected', 'put'], ['/v1/me/attachments', 'post'], ['/v1/me/attachments/rules', 'get'], ['/v1/tickets/{id}', 'get'], ['/v1/tickets/{id}/messages', 'post']];
      for (const [path, method] of routes) expect(Object.keys(paths[path]?.[method]?.responses ?? {}), `${method} ${path}`).toContain('403');
    });

    it('never declares the URL of the key set, nor the material of a configured key, in what a product is', async () => {
      const product = (await documentOf()).components.schemas['Product'] as unknown as { properties: { customerIdentity: { nullable: boolean; properties: Record<string, unknown> } } };
      expect(product.properties.customerIdentity.nullable).toBe(true);
      expect(Object.keys(product.properties.customerIdentity.properties).sort()).toEqual(['algorithms', 'allowedOrigins', 'issuer', 'jwksHost', 'keySource', 'publicKeyIds']); // ADR-0044: the ids of the keys, never the keys
    });
  });

  it('needs neither a database nor MONGODB_URI', async () => {
    const saved = process.env['MONGODB_URI'];
    delete process.env['MONGODB_URI'];
    try {
      await expect(generateOpenApi()).resolves.toContain('/v1/health/ready');
    } finally {
      if (saved !== undefined) process.env['MONGODB_URI'] = saved;
    }
  });

  it.each([['an empty'], ['a blank']])('treats %s MONGODB_URI like a missing one and restores it afterwards', async (kind) => {
    const saved = process.env['MONGODB_URI'];
    const value = kind === 'an empty' ? '' : '   ';
    process.env['MONGODB_URI'] = value;
    try {
      await expect(generateOpenApi()).resolves.toContain('/v1/health/ready');
      expect(process.env['MONGODB_URI']).toBe(value);
    } finally {
      if (saved === undefined) delete process.env['MONGODB_URI'];
      else process.env['MONGODB_URI'] = saved;
    }
  });

  it('keeps a real MONGODB_URI untouched', async () => {
    const saved = process.env['MONGODB_URI'];
    process.env['MONGODB_URI'] = 'mongodb://127.0.0.1:1/real';
    try {
      await generateOpenApi();
      expect(process.env['MONGODB_URI']).toBe('mongodb://127.0.0.1:1/real');
    } finally {
      if (saved === undefined) delete process.env['MONGODB_URI'];
      else process.env['MONGODB_URI'] = saved;
    }
  });

  it('is deterministic: two runs are byte-identical', async () => {
    expect(await generateOpenApi()).toBe(await generateOpenApi());
  });
});
