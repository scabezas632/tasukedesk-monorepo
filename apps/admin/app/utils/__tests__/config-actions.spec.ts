import { describe, expect, it, vi } from 'vitest';
import { requestOf, runConfigAction } from '../config-actions';
import type { ConfigAction } from '../config-actions';

const P = 'p-1';
const cases: Array<[string, ConfigAction, { method: string; url: string; body?: unknown; successKey: string }]> = [
  ['creates a team', { kind: 'team.create', productId: P, name: 'Mesa', level: 1 }, { method: 'POST', url: `/api/products/${P}/teams`, body: { name: 'Mesa', level: 1 }, successKey: 'config.toast.teamCreated' }],
  ['changes a level', { kind: 'team.level', teamId: 't', level: 3 }, { method: 'PUT', url: '/api/teams/t/level', body: { level: 3 }, successKey: 'config.toast.levelChanged' }],
  ['renames a team', { kind: 'team.rename', teamId: 't', name: 'Soporte N2' }, { method: 'PUT', url: '/api/teams/t/name', body: { name: 'Soporte N2' }, successKey: 'config.toast.teamRenamed' }],
  ['makes a product receive internal requests', { kind: 'product.internalRequests', productId: P, receivesInternalRequests: true }, { method: 'PUT', url: `/api/products/${P}/internal-requests`, body: { receivesInternalRequests: true }, successKey: 'config.toast.internalRequestsOn' }],
  ['stops a product receiving internal requests', { kind: 'product.internalRequests', productId: P, receivesInternalRequests: false }, { method: 'PUT', url: `/api/products/${P}/internal-requests`, body: { receivesInternalRequests: false }, successKey: 'config.toast.internalRequestsOff' }],
  ['makes the widget of a product suggest articles', { kind: 'dojo.suggestions', productId: P, suggestsArticles: true }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { suggestsArticles: true }, successKey: 'dojo.settings.suggestions.on' }],
  ['stops the widget of a product suggesting articles', { kind: 'dojo.suggestions', productId: P, suggestsArticles: false }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { suggestsArticles: false }, successKey: 'dojo.settings.suggestions.off' }],
  ['lets the certificates of a product have a public link', { kind: 'dojo.certificates', productId: P, sharesCertificates: true }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { sharesCertificates: true }, successKey: 'dojo.settings.certificates.on' }],
  ['takes the public link from them', { kind: 'dojo.certificates', productId: P, sharesCertificates: false }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { sharesCertificates: false }, successKey: 'dojo.settings.certificates.off' }],
  ['lets the companies of a product see the progress of their people', { kind: 'dojo.companies', productId: P, showsCompanyProgress: true }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { showsCompanyProgress: true }, successKey: 'dojo.settings.companies.on' }],
  ['stops showing it to them', { kind: 'dojo.companies', productId: P, showsCompanyProgress: false }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { showsCompanyProgress: false }, successKey: 'dojo.settings.companies.off' }],
  ['saves how the certificates of a product look, the whole design (ADR-0170 §7)', { kind: 'dojo.certificateDesign', productId: P, certificate: { header: 'logo', frame: 'plain', medal: false, title: { es: 'Diploma', en: '' }, signature: null } }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { certificate: { header: 'logo', frame: 'plain', medal: false, title: { es: 'Diploma', en: '' }, signature: null } }, successKey: 'dojo.certificateDesign.saved' }],
  ['says the name and the page of the academy of a product', { kind: 'dojo.academy', productId: P, academyName: 'Academia', academyUrl: 'https://app.example.com/academia' }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { academyName: 'Academia', academyUrl: 'https://app.example.com/academia' }, successKey: 'dojo.settings.academy.saved' }],
  ['takes them off', { kind: 'dojo.academy', productId: P, academyName: null, academyUrl: null }, { method: 'PATCH', url: `/api/knowledge/products/${P}/settings`, body: { academyName: null, academyUrl: null }, successKey: 'dojo.settings.academy.saved' }],
  ['sets who reads the time in status report', { kind: 'timeInStatusReport.configure', productId: P, minimumRole: 'SUPERVISOR' }, { method: 'PUT', url: `/api/products/${P}/time-in-status-report`, body: { minimumRole: 'SUPERVISOR' }, successKey: 'config.toast.timeInStatusReportConfigured' }],
  ['renames a product', { kind: 'product.rename', productId: P, name: 'iBuilder Cloud' }, { method: 'PUT', url: `/api/products/${P}/name`, body: { name: 'iBuilder Cloud' }, successKey: 'config.toast.productRenamed' }],
  ['adds a member', { kind: 'team.addMember', teamId: 't', agentId: 'a' }, { method: 'POST', url: '/api/teams/t/members', body: { agentId: 'a' }, successKey: 'config.toast.memberAdded' }],
  ['removes a member', { kind: 'team.removeMember', teamId: 't', agentId: 'a' }, { method: 'DELETE', url: '/api/teams/t/members/a', successKey: 'config.toast.memberRemoved' }],
  ['adds a status', { kind: 'status.add', productId: P, name: 'Esperando', category: 'ON_HOLD' }, { method: 'POST', url: `/api/products/${P}/statuses`, body: { name: 'Esperando', category: 'ON_HOLD' }, successKey: 'config.toast.statusAdded' }],
  ['renames a status', { kind: 'status.rename', productId: P, statusId: 's', name: 'Nuevo nombre' }, { method: 'PUT', url: `/api/products/${P}/statuses/s/name`, body: { name: 'Nuevo nombre' }, successKey: 'config.toast.statusRenamed' }],
  ['archives a status', { kind: 'status.archive', productId: P, statusId: 's' }, { method: 'POST', url: `/api/products/${P}/statuses/s/archive`, successKey: 'config.toast.statusArchived' }],
  ['sets the default status', { kind: 'status.default', productId: P, statusId: 's' }, { method: 'PUT', url: `/api/products/${P}/default-new-status`, body: { statusId: 's' }, successKey: 'config.toast.defaultChanged' }],
  ['adds a topic', { kind: 'topic.add', productId: P, name: 'Pagos' }, { method: 'POST', url: `/api/products/${P}/topics`, body: { name: 'Pagos' }, successKey: 'config.toast.topicAdded' }],
  ['renames a topic', { kind: 'topic.rename', topicId: 'tp', name: 'Cobros' }, { method: 'PUT', url: '/api/topics/tp/name', body: { name: 'Cobros' }, successKey: 'config.toast.topicRenamed' }],
  ['archives a topic', { kind: 'topic.archive', topicId: 'tp' }, { method: 'POST', url: '/api/topics/tp/archive', successKey: 'config.toast.topicArchived' }],
  ['deletes a topic (ADR-0115)', { kind: 'topic.delete', topicId: 'tp' }, { method: 'DELETE', url: '/api/topics/tp', successKey: 'config.toast.topicDeleted' }],
  ['deactivates a product (ADR-0115)', { kind: 'product.deactivate', productId: P }, { method: 'POST', url: `/api/products/${P}/deactivate`, successKey: 'platform.toast.productDeactivated' }],
  ['reactivates a product (ADR-0115)', { kind: 'product.reactivate', productId: P }, { method: 'POST', url: `/api/products/${P}/reactivate`, successKey: 'platform.toast.productReactivated' }],
  ['deletes a product (ADR-0115)', { kind: 'product.delete', productId: P }, { method: 'DELETE', url: `/api/products/${P}`, successKey: 'platform.toast.productDeleted' }],
  ['renames a product group (ADR-0116)', { kind: 'productGroup.rename', groupId: 'g', name: 'Suite' }, { method: 'PUT', url: '/api/product-groups/g/name', body: { name: 'Suite' }, successKey: 'platform.toast.productGroupRenamed' }],
  ['deletes a product group', { kind: 'productGroup.delete', groupId: 'g' }, { method: 'DELETE', url: '/api/product-groups/g', successKey: 'platform.toast.productGroupDeleted' }],
  ['adds a product to a group', { kind: 'productGroup.addMember', groupId: 'g', productId: P }, { method: 'POST', url: '/api/product-groups/g/members', body: { productId: P }, successKey: 'platform.toast.productGroupMemberAdded' }],
  ['removes a product from a group', { kind: 'productGroup.removeMember', groupId: 'g', productId: P }, { method: 'DELETE', url: `/api/product-groups/g/members/${P}`, successKey: 'platform.toast.productGroupMemberRemoved' }],
  [
    'adds an alias to a group',
    { kind: 'productGroup.addAlias', groupId: 'g', productId: P, topicId: 'tp', label: 'Pagos' },
    { method: 'POST', url: '/api/product-groups/g/aliases', body: { productId: P, topicId: 'tp', label: 'Pagos' }, successKey: 'platform.toast.productGroupAliasAdded' },
  ],
  ['adds an alias named after its topic', { kind: 'productGroup.addAlias', groupId: 'g', productId: P, topicId: 'tp' }, { method: 'POST', url: '/api/product-groups/g/aliases', body: { productId: P, topicId: 'tp' }, successKey: 'platform.toast.productGroupAliasAdded' }],
  ['renames an alias of a group', { kind: 'productGroup.renameAlias', groupId: 'g', aliasId: 'a', label: 'Cobros' }, { method: 'PUT', url: '/api/product-groups/g/aliases/a/label', body: { label: 'Cobros' }, successKey: 'platform.toast.productGroupAliasRenamed' }],
  ['reorders the aliases of a group', { kind: 'productGroup.reorderAliases', groupId: 'g', aliasIds: ['b', 'a'] }, { method: 'PUT', url: '/api/product-groups/g/aliases/order', body: { aliasIds: ['b', 'a'] }, successKey: 'platform.toast.productGroupAliasesReordered' }],
  ['removes an alias of a group', { kind: 'productGroup.removeAlias', groupId: 'g', aliasId: 'a' }, { method: 'DELETE', url: '/api/product-groups/g/aliases/a', successKey: 'platform.toast.productGroupAliasRemoved' }],
  [
    'configures the customer identity of a product group',
    { kind: 'productGroup.identity', groupId: 'g', issuer: 'https://g.test', publicKeys: [{ kid: 'k', kty: 'OKP' }], allowedOrigins: ['https://g.test'] },
    { method: 'PUT', url: '/api/product-groups/g/customer-identity', body: { issuer: 'https://g.test', publicKeys: [{ kid: 'k', kty: 'OKP' }], allowedOrigins: ['https://g.test'] }, successKey: 'config.toast.identityConfigured' },
  ],
  ['adds a subtopic', { kind: 'topic.add', productId: P, name: 'Acceso', parentTopicId: 'tp' }, { method: 'POST', url: `/api/products/${P}/topics`, body: { name: 'Acceso', parentTopicId: 'tp' }, successKey: 'config.toast.topicAdded' }],
  ['moves a topic under another', { kind: 'topic.move', topicId: 'tp', parentTopicId: 'tq' }, { method: 'PUT', url: '/api/topics/tp/parent', body: { parentTopicId: 'tq' }, successKey: 'config.toast.topicMoved' }],
  ['moves a topic to the root', { kind: 'topic.move', topicId: 'tp', parentTopicId: null }, { method: 'PUT', url: '/api/topics/tp/parent', body: { parentTopicId: null }, successKey: 'config.toast.topicMoved' }],
  ['restores a topic', { kind: 'topic.restore', topicId: 'tp' }, { method: 'POST', url: '/api/topics/tp/restore', successKey: 'config.toast.topicRestored' }],
  ['adds a tag', { kind: 'tag.add', productId: P, name: 'VIP', color: 'purple' }, { method: 'POST', url: `/api/products/${P}/tags`, body: { name: 'VIP', color: 'purple' }, successKey: 'config.toast.tagAdded' }],
  ['renames a tag', { kind: 'tag.rename', tagId: 'tg', name: 'VIP' }, { method: 'PUT', url: '/api/tags/tg/name', body: { name: 'VIP' }, successKey: 'config.toast.tagRenamed' }],
  ['takes the color of a tag away', { kind: 'tag.recolor', tagId: 'tg', color: null }, { method: 'PUT', url: '/api/tags/tg/color', body: { color: null }, successKey: 'config.toast.tagRecolored' }],
  ['archives a tag', { kind: 'tag.archive', tagId: 'tg' }, { method: 'POST', url: '/api/tags/tg/archive', successKey: 'config.toast.tagArchived' }],
  ['restores a tag', { kind: 'tag.restore', tagId: 'tg' }, { method: 'POST', url: '/api/tags/tg/restore', successKey: 'config.toast.tagRestored' }],
  ['sets the tags of a company in a product', { kind: 'companyTags.set', productId: P, companyId: 'co', tagIds: ['tg'] }, { method: 'PUT', url: `/api/products/${P}/company-tags/co`, body: { tagIds: ['tg'] }, successKey: 'config.toast.companyTagsChanged' }],
  ['creates a company', { kind: 'company.create', name: 'Acme' }, { method: 'POST', url: '/api/companies', body: { name: 'Acme' }, successKey: 'config.toast.companyCreated' }],
  ['renames a company', { kind: 'company.rename', companyId: 'c', name: 'Acme SA' }, { method: 'PUT', url: '/api/companies/c/name', body: { name: 'Acme SA' }, successKey: 'config.toast.companyRenamed' }],
  ['removes a domain from a company', { kind: 'company.removeDomain', companyId: 'c', domain: 'acme.test' }, { method: 'DELETE', url: '/api/companies/c/domains/acme.test', successKey: 'config.toast.domainRemoved' }],
  ['adds a domain to a company', { kind: 'company.addDomain', companyId: 'c', domain: 'acme.test' }, { method: 'POST', url: '/api/companies/c/domains', body: { domain: 'acme.test' }, successKey: 'config.toast.domainAdded' }],
  ['dismisses a company suggestion', { kind: 'companySuggestion.dismiss', domain: 'acme.cl' }, { method: 'POST', url: '/api/company-suggestions/acme.cl/dismiss', successKey: 'config.toast.suggestionDismissed' }],
  ['restores a company suggestion', { kind: 'companySuggestion.restore', domain: 'acme.cl' }, { method: 'POST', url: '/api/company-suggestions/acme.cl/restore', successKey: 'config.toast.suggestionRestored' }],
  ['registers an agent', { kind: 'agent.register', displayName: 'Barbara Liskov' }, { method: 'POST', url: '/api/agents', body: { displayName: 'Barbara Liskov' }, successKey: 'platform.toast.agentRegistered' }],
  [
    'registers an agent with an e-mail',
    { kind: 'agent.register', displayName: 'Grace Hopper', email: 'grace@example.test' },
    { method: 'POST', url: '/api/agents', body: { displayName: 'Grace Hopper', email: 'grace@example.test' }, successKey: 'platform.toast.agentRegistered' },
  ],
  [
    'links an identity',
    { kind: 'agent.linkIdentity', agentId: 'a', provider: 'dev-idp', subject: 'barbara' },
    { method: 'POST', url: '/api/agents/a/identities', body: { provider: 'dev-idp', subject: 'barbara' }, successKey: 'platform.toast.identityLinked' },
  ],
  ['grants a role', { kind: 'agent.grantRole', agentId: 'a', productId: P, role: 'SUPERVISOR' }, { method: 'PUT', url: `/api/agents/a/roles/${P}`, body: { role: 'SUPERVISOR' }, successKey: 'platform.toast.roleGranted' }],
  ['changes a role', { kind: 'agent.changeRole', agentId: 'a', productId: P, role: 'PRODUCT_ADMIN' }, { method: 'PUT', url: `/api/agents/a/roles/${P}`, body: { role: 'PRODUCT_ADMIN' }, successKey: 'platform.toast.roleChanged' }],
  ['revokes a role', { kind: 'agent.revokeRole', agentId: 'a', productId: P }, { method: 'DELETE', url: `/api/agents/a/roles/${P}`, successKey: 'platform.toast.roleRevoked' }],
  ['grants a role in Dojo', { kind: 'agent.grantKnowledgeRole', agentId: 'a', productId: P, role: 'AUTHOR' }, { method: 'PUT', url: `/api/agents/a/knowledge-roles/${P}`, body: { role: 'AUTHOR' }, successKey: 'platform.toast.roleGranted' }],
  ['changes a role in Dojo', { kind: 'agent.changeKnowledgeRole', agentId: 'a', productId: P, role: 'EDITOR' }, { method: 'PUT', url: `/api/agents/a/knowledge-roles/${P}`, body: { role: 'EDITOR' }, successKey: 'platform.toast.roleChanged' }],
  ['revokes a role in Dojo', { kind: 'agent.revokeKnowledgeRole', agentId: 'a', productId: P }, { method: 'DELETE', url: `/api/agents/a/knowledge-roles/${P}`, successKey: 'platform.toast.roleRevoked' }],
  ['grants the role Publicador', { kind: 'agent.grantPublisher', agentId: 'a' }, { method: 'PUT', url: '/api/agents/a/bulletin-publisher', successKey: 'platform.toast.roleGranted' }],
  ['names who attends the personal data requests', { kind: 'agent.privacyOfficer', agentId: 'a', privacyOfficer: true }, { method: 'PUT', url: '/api/agents/a/privacy-officer', successKey: 'platform.toast.privacyOfficerMarked' }],
  ['takes that permission away', { kind: 'agent.privacyOfficer', agentId: 'a', privacyOfficer: false }, { method: 'DELETE', url: '/api/agents/a/privacy-officer', successKey: 'platform.toast.privacyOfficerUnmarked' }],
  ['revokes the role Publicador', { kind: 'agent.revokePublisher', agentId: 'a' }, { method: 'DELETE', url: '/api/agents/a/bulletin-publisher', successKey: 'platform.toast.roleRevoked' }],
  ['marks a platform admin', { kind: 'agent.platformAdmin', agentId: 'a', platformAdmin: true }, { method: 'PUT', url: '/api/agents/a/platform-admin', successKey: 'platform.toast.platformAdminMarked' }],
  ['unmarks a platform admin', { kind: 'agent.platformAdmin', agentId: 'a', platformAdmin: false }, { method: 'DELETE', url: '/api/agents/a/platform-admin', successKey: 'platform.toast.platformAdminUnmarked' }],
  ['deactivates an agent', { kind: 'agent.deactivate', agentId: 'a' }, { method: 'POST', url: '/api/agents/a/deactivation', successKey: 'platform.toast.agentDeactivated' }],
  ['revokes the invitation of an agent', { kind: 'agent.revokeInvitation', agentId: 'a' }, { method: 'DELETE', url: '/api/agents/a/invitations', successKey: 'platform.toast.invitationRevoked' }],
  ['reactivates an agent', { kind: 'agent.reactivate', agentId: 'a' }, { method: 'POST', url: '/api/agents/a/reactivation', successKey: 'platform.toast.agentReactivated' }],
  // ADR-0102 §2.10: a DELETE that carries its reason in the body.
  ['removes the image of another agent with a reason', { kind: 'agent.removeAvatar', agentId: 'a', reason: 'IMPERSONATION' }, { method: 'DELETE', url: '/api/agents/a/avatar', body: { reason: 'IMPERSONATION' }, successKey: 'platform.toast.avatarRemoved' }],
  ['revokes an API key', { kind: 'apiKey.revoke', keyId: 'k' }, { method: 'POST', url: '/api/api-keys/k/revocation', successKey: 'platform.toast.keyRevoked' }],
  [
    'creates an identity provider',
    { kind: 'provider.create', request: { kind: 'GOOGLE', slug: 'gmail', displayName: 'Gmail', clientId: 'c', clientSecret: 's', redirectUris: ['https://d.example.com/cb'] } },
    { method: 'POST', url: '/api/identity-providers', body: { kind: 'GOOGLE', slug: 'gmail', displayName: 'Gmail', clientId: 'c', clientSecret: 's', redirectUris: ['https://d.example.com/cb'] }, successKey: 'platform.toast.providerCreated' },
  ],
  ['edits an identity provider', { kind: 'provider.update', providerId: 'p', request: { displayName: 'Gmail' } }, { method: 'PUT', url: '/api/identity-providers/p', body: { displayName: 'Gmail' }, successKey: 'platform.toast.providerUpdated' }],
  ['enables an identity provider', { kind: 'provider.enabled', providerId: 'p', enabled: true }, { method: 'PUT', url: '/api/identity-providers/p/enabled', successKey: 'platform.toast.providerEnabled' }],
  ['disables an identity provider', { kind: 'provider.enabled', providerId: 'p', enabled: false }, { method: 'DELETE', url: '/api/identity-providers/p/enabled', successKey: 'platform.toast.providerDisabled' }],
  ['deletes an identity provider', { kind: 'provider.remove', providerId: 'p' }, { method: 'DELETE', url: '/api/identity-providers/p', successKey: 'platform.toast.providerRemoved' }],
  ['rotates a client key', { kind: 'provider.rotateKey', providerId: 'p' }, { method: 'POST', url: '/api/identity-providers/p/client-keys', successKey: 'platform.toast.keyRotated' }],
  ['removes a client key', { kind: 'provider.removeKey', providerId: 'p', kid: 'k-1' }, { method: 'DELETE', url: '/api/identity-providers/p/client-keys/k-1', successKey: 'platform.toast.clientKeyRemoved' }],
  [
    'configures the identity',
    { kind: 'identity.configure', productId: P, issuer: 'https://a.test', jwksUri: 'https://a.test/jwks', algorithms: ['ES256'] },
    { method: 'PUT', url: `/api/products/${P}/customer-identity`, body: { issuer: 'https://a.test', jwksUri: 'https://a.test/jwks', algorithms: ['ES256'] }, successKey: 'config.toast.identityConfigured' },
  ],
  [
    'configures the identity without algorithms',
    { kind: 'identity.configure', productId: P, issuer: 'https://a.test', jwksUri: 'https://a.test/jwks' },
    { method: 'PUT', url: `/api/products/${P}/customer-identity`, body: { issuer: 'https://a.test', jwksUri: 'https://a.test/jwks' }, successKey: 'config.toast.identityConfigured' },
  ],
  [
    'configures the replies of the product (ADR-0048 §8)',
    { kind: 'replies.configure', productId: P, settings: { undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'en' } },
    { method: 'PUT', url: `/api/products/${P}/reply-settings`, body: { undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'en' }, successKey: 'config.toast.repliesConfigured' },
  ],
  [
    'registers a support mailbox (ADR-0048 §3)',
    { kind: 'mailbox.register', address: 'soporte@acme.test', aliases: ['ayuda@acme.test'], productId: null, plusAddressing: true, mode: 'READ_ONLY' },
    { method: 'POST', url: '/api/mailboxes', body: { address: 'soporte@acme.test', aliases: ['ayuda@acme.test'], productId: null, plusAddressing: true, mode: 'READ_ONLY' }, successKey: 'mailboxes.toast.registered' },
  ],
  [
    'changes a mailbox',
    { kind: 'mailbox.update', mailboxId: 'm/1', aliases: [], plusAddressing: false, mode: 'ACTIVE' },
    { method: 'PUT', url: '/api/mailboxes/m%2F1', body: { aliases: [], plusAddressing: false, mode: 'ACTIVE' }, successKey: 'mailboxes.toast.updated' },
  ],
  // ADR-0118 §2, §4, §9: the custom field catalog of a product and the rules its topics fix.
  [
    'adds a custom field',
    { kind: 'customField.add', productId: P, field: { key: 'platform', type: 'SELECT', label: 'Plataforma', options: [{ value: 'web', label: 'Web' }], defaultRule: 'OPTIONAL' } },
    { method: 'POST', url: `/api/products/${P}/custom-fields`, body: { key: 'platform', type: 'SELECT', label: 'Plataforma', options: [{ value: 'web', label: 'Web' }], defaultRule: 'OPTIONAL' }, successKey: 'config.toast.customFieldAdded' },
  ],
  [
    'changes a custom field',
    { kind: 'customField.change', productId: P, fieldId: 'f/1', field: { label: 'Plataforma', help: null, options: [], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: null } },
    {
      method: 'PUT',
      url: `/api/products/${P}/custom-fields/f%2F1`,
      body: { label: 'Plataforma', help: null, options: [], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
      successKey: 'config.toast.customFieldChanged',
    },
  ],
  ['orders the custom fields', { kind: 'customField.reorder', productId: P, fieldIds: ['f2', 'f1'] }, { method: 'PUT', url: `/api/products/${P}/custom-fields/order`, body: { fieldIds: ['f2', 'f1'] }, successKey: 'config.toast.customFieldsReordered' }],
  ['archives a custom field', { kind: 'customField.archive', productId: P, fieldId: 'f1' }, { method: 'POST', url: `/api/products/${P}/custom-fields/f1/archive`, successKey: 'config.toast.customFieldArchived' }],
  ['restores a custom field', { kind: 'customField.restore', productId: P, fieldId: 'f1' }, { method: 'POST', url: `/api/products/${P}/custom-fields/f1/restore`, successKey: 'config.toast.customFieldRestored' }],
  // ADR-0120 §2, §7: a product uses a field of the organization, with its default rule, and stops using it.
  ['adopts a field of the organization', { kind: 'customField.adopt', productId: P, fieldId: 'o1', defaultRule: 'OPTIONAL' }, { method: 'POST', url: `/api/products/${P}/custom-fields/o1/adopt`, body: { defaultRule: 'OPTIONAL' }, successKey: 'config.toast.customFieldAdopted' }],
  // ADR-0120 §5: the tenant admin makes a field of the product the organization's.
  ['promotes a field to the organization', { kind: 'customField.promote', productId: P, fieldId: 'f/1' }, { method: 'POST', url: '/api/organization/custom-fields/promotions', body: { productId: P, fieldId: 'f/1' }, successKey: 'config.toast.customFieldPromoted' }],
  ['stops using a field of the organization', { kind: 'customField.stopUsing', productId: P, fieldId: 'o1' }, { method: 'POST', url: `/api/products/${P}/custom-fields/o1/stop-using`, successKey: 'config.toast.customFieldStoppedUsing' }],
  // ADR-0120 §1, §3, §7: the tenant admin's catalog of the organization.
  ['adds a field of the organization', { kind: 'organizationField.add', field: { key: 'plan', type: 'TEXT', label: 'Plan' } }, { method: 'POST', url: '/api/organization/custom-fields', body: { key: 'plan', type: 'TEXT', label: 'Plan' }, successKey: 'organizationFields.toast.added' }],
  ['changes a field of the organization', { kind: 'organizationField.change', fieldId: 'o/1', field: { label: 'Plan', help: null, options: [] } }, { method: 'PUT', url: '/api/organization/custom-fields/o%2F1', body: { label: 'Plan', help: null, options: [] }, successKey: 'organizationFields.toast.changed' }],
  ['archives a field of the organization', { kind: 'organizationField.archive', fieldId: 'o1' }, { method: 'POST', url: '/api/organization/custom-fields/o1/archive', successKey: 'organizationFields.toast.archived' }],
  ['restores a field of the organization', { kind: 'organizationField.restore', fieldId: 'o1' }, { method: 'POST', url: '/api/organization/custom-fields/o1/restore', successKey: 'organizationFields.toast.restored' }],
  [
    'fixes the rule of a field on a topic',
    { kind: 'fieldRule.set', productId: P, topicId: 't1', fieldId: 'f1', rule: 'REQUIRED' },
    { method: 'PUT', url: `/api/products/${P}/topics/t1/field-rules/f1`, body: { rule: 'REQUIRED' }, successKey: 'config.toast.fieldRuleSet' },
  ],
  ['gives the rule of a field back to inheritance', { kind: 'fieldRule.clear', productId: P, topicId: 't1', fieldId: 'f1' }, { method: 'DELETE', url: `/api/products/${P}/topics/t1/field-rules/f1`, successKey: 'config.toast.fieldRuleCleared' }],
  ['disconnects a mailbox', { kind: 'mailbox.disconnect', mailboxId: 'm1' }, { method: 'DELETE', url: '/api/mailboxes/m1/connection', successKey: 'mailboxes.toast.disconnected' }],
];

describe('the request of each configuration action', () => {
  it.each(cases)('%s', (_label, action, expected) => {
    expect(requestOf(action)).toEqual(expected);
  });

  it('encodes the ids it puts in a path', () => {
    expect(requestOf({ kind: 'topic.archive', topicId: 'a/b' }).url).toBe('/api/topics/a%2Fb/archive');
  });
});

describe('running an action', () => {
  const problem = (code: string) => Object.assign(new Error(code), { statusCode: 409, data: { data: { code } } });

  it('sends the request, says it worked, reads the configuration again and reports success', async () => {
    const api = vi.fn().mockResolvedValue(undefined);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    const outcome = await runConfigAction({ kind: 'topic.add', productId: P, name: 'Pagos' }, { api, refresh, notify });
    expect(outcome).toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith('/api/products/p-1/topics', { method: 'POST', body: { name: 'Pagos' } });
    expect(notify).toHaveBeenCalledWith('config.toast.topicAdded');
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('says it worked only once the configuration was read again, so what the screen shows is what was saved', async () => {
    let reread!: () => void;
    const refresh = vi.fn(() => new Promise<void>((resolve) => (reread = resolve)));
    const notify = vi.fn();
    const running = runConfigAction({ kind: 'topic.add', productId: P, name: 'Pagos' }, { api: vi.fn().mockResolvedValue(undefined), refresh, notify });
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(notify).not.toHaveBeenCalled();
    reread();
    expect(await running).toEqual({ ok: true });
    expect(notify).toHaveBeenCalledWith('config.toast.topicAdded');
  });

  it('still says it worked when the new reading failed', async () => {
    const notify = vi.fn();
    await runConfigAction({ kind: 'topic.archive', topicId: 'tp' }, { api: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockRejectedValue(new Error('down')), notify });
    expect(notify).toHaveBeenCalledWith('config.toast.topicArchived');
  });

  it('sends no body when the action has none', async () => {
    const api = vi.fn().mockResolvedValue(undefined);
    await runConfigAction({ kind: 'topic.archive', topicId: 'tp' }, { api, refresh: vi.fn().mockResolvedValue(undefined), notify: vi.fn() });
    expect(api).toHaveBeenCalledWith('/api/topics/tp/archive', { method: 'POST' });
  });

  it('reports the code of a refusal, announces nothing and does not read again', async () => {
    const api = vi.fn().mockRejectedValue(problem('STATUS_NAME_TAKEN'));
    const refresh = vi.fn();
    const notify = vi.fn();
    expect(await runConfigAction({ kind: 'status.add', productId: P, name: 'Nuevo', category: 'NEW' }, { api, refresh, notify })).toEqual({ ok: false, code: 'STATUS_NAME_TAKEN' });
    expect(notify).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  // ADR-0087 §5: a refused signature says why (an unknown field, a field in a link, a file not its own...), so the settings screen can say it in words.
  it('reports the fixed reason of a refusal along with its code', async () => {
    const api = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { statusCode: 422, data: { data: { code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason: 'FIELD_OUTSIDE_TEXT' } } }));
    const settings = { undoWindowSeconds: 10, senderName: 'PRODUCT_ONLY' as const, signature: '`{{agent.displayName}}`', customerLanguage: 'es' as const };
    expect(await runConfigAction({ kind: 'replies.configure', productId: P, settings }, { api, refresh: vi.fn(), notify: vi.fn() })).toEqual({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'FIELD_OUTSIDE_TEXT' });
  });

  // ADR-0118 §2, §5: a refused field names the input it is about, and a field that cannot be archived names the field its condition controls.
  it('reports the input a refused custom field names and the field that depends on it', async () => {
    const invalid = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { statusCode: 422, data: { data: { code: 'INVALID_CUSTOM_FIELD_DATA', field: 'options' } } }));
    expect(await runConfigAction({ kind: 'customField.archive', productId: P, fieldId: 'f1' }, { api: invalid, refresh: vi.fn(), notify: vi.fn() })).toEqual({ ok: false, code: 'INVALID_CUSTOM_FIELD_DATA', field: 'options' });
    const controls = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { statusCode: 409, data: { data: { code: 'CUSTOM_FIELD_CONTROLS_OTHERS', dependentFieldId: '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03' } } }));
    expect(await runConfigAction({ kind: 'customField.archive', productId: P, fieldId: 'f1' }, { api: controls, refresh: vi.fn(), notify: vi.fn() })).toEqual({
      ok: false,
      code: 'CUSTOM_FIELD_CONTROLS_OTHERS',
      dependentFieldId: '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03',
    });
  });

  // ADR-0120 §7: a field of the organization in use is refused naming the products by id, which the page says by their names.
  it('reports the products a refused field of the organization names', async () => {
    const inUse = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { statusCode: 409, data: { data: { code: 'ORGANIZATION_CUSTOM_FIELD_IN_USE', productIds: ['p1', 'p2', 7] } } }));
    expect(await runConfigAction({ kind: 'organizationField.archive', fieldId: 'o1' }, { api: inUse, refresh: vi.fn(), notify: vi.fn() })).toEqual({ ok: false, code: 'ORGANIZATION_CUSTOM_FIELD_IN_USE', productIds: ['p1', 'p2'] });
  });

  it('reports a refusal by its code only, never a contrast member beside it: a widget appearance is never refused for contrast (ADR-0119)', async () => {
    const violation = { theme: 'light', pair: 'edge/surface', ratio: 1.6, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' };
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [violation] }];
    const api = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { statusCode: 422, data: { data: { code: 'VALIDATION_FAILED', violations: [violation], products } } }));
    expect(await runConfigAction({ kind: 'topic.archive', topicId: 'tp' }, { api, refresh: vi.fn(), notify: vi.fn() })).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it('still reports success when the write went through and the new reading failed: the change is not lost', async () => {
    const outcome = await runConfigAction(
      { kind: 'topic.archive', topicId: 'tp' },
      { api: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockRejectedValue(new Error('down')), notify: vi.fn() },
    );
    expect(outcome).toEqual({ ok: true });
  });
});
