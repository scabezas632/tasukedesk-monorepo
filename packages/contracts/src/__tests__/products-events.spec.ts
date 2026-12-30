import { describe, expect, it } from 'vitest';
import { productsEventSchemas } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000bb';
const AGENT = '00000000-0000-7000-8000-00000000a001';
const POLICY = '00000000-0000-7000-8000-0000000000cc';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const GROUP = '00000000-0000-7000-8000-0000000000ee';
const ALIAS = '00000000-0000-7000-8000-0000000000e1';
const ALIAS_2 = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';

const valid = {
  'products.product-created': { productId: ID, prefix: 'IBU' },
  // A rename says which product, never the old or the new name (golden rule 7).
  'products.product-renamed': { productId: ID },
  // ADR-0115 §4: which product stopped or resumed taking tickets, ids only.
  'products.product-deactivated': { productId: ID },
  'products.product-reactivated': { productId: ID },
  // ADR-0115 §3: which product was deleted for good, ids only.
  'products.product-deleted': { productId: ID },
  'products.team-created': { teamId: TEAM, productId: ID, level: 1 },
  'products.team-level-changed': { teamId: TEAM, productId: ID, from: 2, to: 1 },
  'products.team-renamed': { teamId: TEAM, productId: ID },
  'products.team-member-added': { teamId: TEAM, productId: ID, agentId: AGENT },
  'products.team-member-removed': { teamId: TEAM, productId: ID, agentId: AGENT },
  // The issuer and the key set URL a product configured are configuration, not the audit trail: the event says only that they changed.
  'products.customer-identity-configured': { productId: ID },
  'products.reply-settings-configured': { productId: ID },
  'products.acknowledgement-configured': { productId: ID },
  'products.escalation-notice-configured': { productId: ID },
  'products.satisfaction-survey-configured': { productId: ID },
  'products.widget-appearance-configured': { productId: ID },
  'products.brand-configured': { productId: ID, options: ['colors', 'logo', 'tasuCategory'] },
  'products.public-pages-configured': { productId: ID, options: ['header', 'texts'] },
  'products.internal-requests-configured': { productId: ID },
  'products.mcp-actions-configured': { productId: ID, reply: true },
  'products.mcp-content-configured': { productId: ID, conversation: true, internalNotes: false, escalationDialogue: false, ticketData: true, attachments: true },
  'products.time-in-status-report-configured': { productId: ID },
  'products.sla-configured': { productId: ID },
  'products.sla-policy-created': { productId: ID, policyId: POLICY },
  'products.sla-policy-updated': { productId: ID, policyId: POLICY },
  'products.sla-policy-deleted': { productId: ID, policyId: POLICY, defaultPolicyId: ID },
  'products.default-sla-policy-changed': { productId: ID, policyId: POLICY, previousPolicyId: ID },
  'products.company-sla-policy-assigned': { productId: ID, companyId: COMPANY, policyId: POLICY },
  // ADR-0072 §9, ADR-0087 §5: detached signature files purged by their retention, by id, count and bytes; never a name nor a hash.
  'products.signature-attachments-expired': { productId: ID, attachmentIds: [TEAM, POLICY], count: 2, bytes: 2048 },
  // ADR-0116: product groups. Ids only: never the group's name nor an alias label (golden rule 7).
  'products.product-group-created': { groupId: GROUP },
  'products.product-group-renamed': { groupId: GROUP },
  'products.product-group-deleted': { groupId: GROUP },
  'products.product-group-member-added': { groupId: GROUP, productId: ID },
  'products.product-group-member-removed': { groupId: GROUP, productId: ID, removedAliasIds: [ALIAS] },
  'products.product-group-customer-identity-configured': { groupId: GROUP },
  'products.product-group-widget-appearance-configured': { groupId: GROUP },
  'products.product-group-alias-added': { groupId: GROUP, aliasId: ALIAS, productId: ID, topicId: TOPIC },
  'products.product-group-alias-renamed': { groupId: GROUP, aliasId: ALIAS },
  'products.product-group-alias-removed': { groupId: GROUP, aliasId: ALIAS },
  'products.product-group-aliases-reordered': { groupId: GROUP, aliasIds: [ALIAS_2, ALIAS] },
} as const;

describe('productsEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the events the products context records', () => {
    expect(Object.keys(productsEventSchemas).sort()).toEqual(Object.keys(valid).sort());
  });

  it.each(Object.entries(valid))('accepts a well-formed %s', (type, payload) => {
    expect(productsEventSchemas[type as keyof typeof productsEventSchemas].safeParse(payload).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): a name or any other key refuses the event instead of leaking.
  it.each(Object.entries(valid))('refuses a %s that carries a key it does not declare, such as a name', (type, payload) => {
    expect(productsEventSchemas[type as keyof typeof productsEventSchemas].safeParse({ ...payload, name: 'iBuilder' }).success).toBe(false);
  });

  it.each(Object.entries(valid))('refuses a %s with a missing key', (type, payload) => {
    const rest = Object.fromEntries(Object.entries(payload).slice(1)); // the first key is gone
    expect(productsEventSchemas[type as keyof typeof productsEventSchemas].safeParse(rest).success).toBe(false);
  });

  it.each([
    ['a lower case prefix', 'products.product-created', { productId: ID, prefix: 'ibu' }],
    ['a six letter prefix', 'products.product-created', { productId: ID, prefix: 'ABCDEF' }],
    ['the reserved prefix', 'products.product-created', { productId: ID, prefix: 'TRI' }],
    ['level 0', 'products.team-created', { teamId: TEAM, productId: ID, level: 0 }],
    ['a fractional level', 'products.team-created', { teamId: TEAM, productId: ID, level: 1.5 }],
    ['an id that is not a UUID', 'products.team-member-added', { teamId: TEAM, productId: ID, agentId: 'ada' }],
    ['a level change with a bad target', 'products.team-level-changed', { teamId: TEAM, productId: ID, from: 1, to: 0 }],
    ['a reply settings event with the signature in it', 'products.reply-settings-configured', { productId: ID, signature: '{{agent.displayName}}' }],
    ['an acknowledgement event with the template in it', 'products.acknowledgement-configured', { productId: ID, template: 'Ticket {{ticket.number}}' }],
    ['an escalation notice event with the template in it', 'products.escalation-notice-configured', { productId: ID, template: 'Hola {{contact.firstName}}' }],
    ['an SLA event with the calendar in it', 'products.sla-configured', { productId: ID, timeZone: 'America/Santiago' }],
    ['an SLA policy event with the policy name in it', 'products.sla-policy-created', { productId: ID, policyId: POLICY, policyName: 'Premium' }],
    ['an assignment that names a company that is not an id', 'products.company-sla-policy-assigned', { productId: ID, companyId: 'Acme', policyId: POLICY }],
    ['a customer identity event with the issuer in it', 'products.customer-identity-configured', { productId: ID, issuer: 'https://auth.acme.example.com' }],
    ['a signature purge without files', 'products.signature-attachments-expired', { productId: ID, attachmentIds: [], count: 0, bytes: 0 }],
    ['a signature purge that names a file by its name', 'products.signature-attachments-expired', { productId: ID, attachmentIds: ['logo.png'], count: 1, bytes: 10 }],
    ['a signature purge with negative bytes', 'products.signature-attachments-expired', { productId: ID, attachmentIds: [TEAM], count: 1, bytes: -1 }],
    ['a signature purge with the hash in it', 'products.signature-attachments-expired', { productId: ID, attachmentIds: [TEAM], count: 1, bytes: 10, sha256: 'a'.repeat(64) }],
    ['a customer identity event with the key set URL in it', 'products.customer-identity-configured', { productId: ID, jwksUri: 'https://auth.acme.example.com/jwks.json' }],
    ['a group rename with the name in it', 'products.product-group-renamed', { groupId: GROUP, name: 'iBuilder' }],
    ['a group identity event with the issuer in it', 'products.product-group-customer-identity-configured', { groupId: GROUP, issuer: 'https://auth.acme.example.com' }],
    ['an alias added with its label in it', 'products.product-group-alias-added', { groupId: GROUP, aliasId: ALIAS, productId: ID, topicId: TOPIC, label: 'Anomalía' }],
    ['an alias rename with the label in it', 'products.product-group-alias-renamed', { groupId: GROUP, aliasId: ALIAS, label: 'Anomalía' }],
    ['a member removal that names an alias by its label', 'products.product-group-member-removed', { groupId: GROUP, productId: ID, removedAliasIds: ['Anomalía'] }],
    ['an MCP content event with a flag that is not a boolean', 'products.mcp-content-configured', { productId: ID, conversation: 'yes', internalNotes: false, escalationDialogue: false, ticketData: false }],
    ['a group id that is not a UUID', 'products.product-group-created', { groupId: 'ibuilder' }],
    ['a reorder of a single alias', 'products.product-group-aliases-reordered', { groupId: GROUP, aliasIds: [ALIAS] }],
    ['a reorder that repeats an alias', 'products.product-group-aliases-reordered', { groupId: GROUP, aliasIds: [ALIAS, ALIAS] }],
  ] as const)('refuses %s', (_, type, payload) => {
    expect(productsEventSchemas[type].safeParse(payload).success).toBe(false);
  });

  it('accepts the clearing of a company assignment (ADR-0060 §3: no policy, the default applies)', () => {
    expect(productsEventSchemas['products.company-sla-policy-assigned'].safeParse({ productId: ID, companyId: COMPANY, policyId: null }).success).toBe(true);
  });

  it('accepts the removal of a member that had no aliases in the group (ADR-0116 §10)', () => {
    expect(productsEventSchemas['products.product-group-member-removed'].safeParse({ groupId: GROUP, productId: ID, removedAliasIds: [] }).success).toBe(true);
  });
});
