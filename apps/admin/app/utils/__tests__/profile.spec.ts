import { describe, expect, it } from 'vitest';
import type { AgentProfile } from '@tasuke/sdk';
import { alsoOnSlack } from '../notifications';
import { identityRows, linkableProviders, linkOutcome, nameSource, notificationRows, PROFILE_NOTIFICATION_KINDS, providerPicture, unlinkRefusalKey } from '../profile';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b',
  displayName: 'Ana Rivas',
  displayNameProvider: 'workspace',
  email: 'ana@example.com',
  avatar: null,
  identities: [
    { provider: 'workspace', providerDisplayName: 'Google Workspace', kind: 'GOOGLE_WORKSPACE', accountManagementUrl: 'https://myaccount.google.com', current: true },
    { provider: 'okta', providerDisplayName: null, kind: 'OIDC', accountManagementUrl: null, current: false },
  ],
  preferences: { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} },
  ...over,
});

describe('the access card', () => {
  it('lists each identity by its provider’s name (its slug when the provider is gone), never a subject, with its management link', () => {
    expect(identityRows(profile())).toEqual([
      { provider: 'workspace', label: 'Google Workspace', current: true, manageUrl: 'https://myaccount.google.com', canUnlink: false },
      { provider: 'okta', label: 'okta', current: false, canUnlink: true },
    ]);
  });

  // ADR-0102 §4.2: the instant each identity last opened a session; none recorded (null), or an API from before that does not say (absent), are the same unknown.
  it('carries when each identity last signed in, and nothing when no sign-in was recorded or the API does not say', () => {
    const rows = identityRows(profile({
      identities: [
        { provider: 'workspace', providerDisplayName: 'Google Workspace', kind: 'GOOGLE_WORKSPACE', accountManagementUrl: null, current: true, lastSignInAt: '2026-11-07T13:05:00.000Z' },
        { provider: 'okta', providerDisplayName: 'Okta', kind: 'OIDC', accountManagementUrl: null, current: false, lastSignInAt: null },
        { provider: 'bridge', providerDisplayName: 'Bridge', kind: 'BRIDGE', accountManagementUrl: null, current: false },
      ],
    }));
    expect(rows.map((row) => row.lastSignInAt)).toEqual(['2026-11-07T13:05:00.000Z', undefined, undefined]);
    expect(rows.map((row) => 'lastSignInAt' in row)).toEqual([true, false, false]);
  });

  it('offers no unlink of the only identity, which the API would refuse anyway', () => {
    const [only] = identityRows(profile({ identities: [{ provider: 'okta', providerDisplayName: 'Okta', kind: 'OIDC', accountManagementUrl: null, current: false }] }));
    expect(only?.canUnlink).toBe(false);
  });

  it('never offers a management link that is not https', () => {
    const [row] = identityRows(profile({ identities: [{ provider: 'x', providerDisplayName: 'X', kind: 'OIDC', accountManagementUrl: 'javascript:alert(1)', current: true }] }));
    expect(row).not.toHaveProperty('manageUrl');
  });

  it('offers to link only the providers the agent has no identity at yet', () => {
    expect(linkableProviders(profile(), [{ name: 'workspace', label: 'Google Workspace' }, { name: 'entra', label: 'Entra ID' }])).toEqual([{ name: 'entra', label: 'Entra ID' }]);
  });

  it.each([
    ['LAST_IDENTITY_CANNOT_BE_UNLINKED', 'profile.access.unlink.refused.LAST_IDENTITY_CANNOT_BE_UNLINKED'],
    ['CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED', 'profile.access.current'],
    ['CURRENT_SESSION_UNKNOWN', 'profile.access.current'],
    ['RATE_LIMITED', 'profile.access.unlink.refused.other'],
  ])('says the refusal %s with %s', (code, key) => {
    expect(unlinkRefusalKey(code)).toBe(key);
  });

  it.each([
    [{ link: 'LINKED' }, { tone: 'success', key: 'profile.access.link.outcome.LINKED' }],
    [{ link: 'IDENTITY_ALREADY_LINKED' }, { tone: 'error', key: 'profile.access.link.outcome.IDENTITY_ALREADY_LINKED' }],
    [{ link: '<script>' }, { tone: 'error', key: 'profile.access.link.outcome.UNKNOWN' }],
    [{}, undefined],
    [{ link: ['LINKED', 'LINKED'] }, undefined],
  ] as const)('reads the outcome of a link from the address %j', (query, outcome) => {
    expect(linkOutcome(query)).toEqual(outcome);
  });
});

describe('the identity card', () => {
  it('says which provider manages the name, with its management link', () => {
    expect(nameSource(profile())).toEqual({ label: 'Google Workspace', manageUrl: 'https://myaccount.google.com' });
    expect(nameSource(profile({ displayNameProvider: null }))).toBeUndefined();
  });

  it('offers the provider photo only for a session of a trusted provider (Google Workspace or OIDC), never Google personal or a bridge', () => {
    expect(providerPicture(profile())).toBe('Google Workspace');
    const google = profile({ identities: [{ provider: 'gmail', providerDisplayName: 'Gmail', kind: 'GOOGLE', accountManagementUrl: null, current: true }] });
    expect(providerPicture(google)).toBeUndefined();
    const bridge = profile({ identities: [{ provider: 'dev-idp', providerDisplayName: 'Dev', kind: 'BRIDGE', accountManagementUrl: null, current: true }] });
    expect(providerPicture(bridge)).toBeUndefined();
    expect(providerPicture(profile({ identities: [] }))).toBeUndefined();
  });
});

describe('the notifications card', () => {
  it('lists every kind with its PANEL choice, on by default, and locks the two that always sound', () => {
    const rows = notificationRows({ CUSTOMER_MESSAGE: { PANEL: false } });
    expect(rows).toHaveLength(PROFILE_NOTIFICATION_KINDS.length);
    expect(rows.find((row) => row.kind === 'CUSTOMER_MESSAGE')).toEqual({ kind: 'CUSTOMER_MESSAGE', locked: false, alerts: false });
    expect(rows.find((row) => row.kind === 'ESCALATION_OPENED')).toEqual({ kind: 'ESCALATION_OPENED', locked: false, alerts: true });
    expect(rows.filter((row) => row.locked).map((row) => row.kind)).toEqual(['TICKET_ASSIGNED', 'SLA_BREACHED']);
    expect(rows.filter((row) => row.locked).every((row) => row.alerts)).toBe(true);
  });

  // ADR-0154 §2: the notice that the origin ticket of a request ended can be silenced like any other, and is on by default.
  it('offers the notice of an origin ticket ended, on by default', () => {
    expect(notificationRows(undefined).find((row) => row.kind === 'INTERNAL_REQUEST_ORIGIN_ENDED')).toEqual({ kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', locked: false, alerts: true });
  });

  // ADR-0118 §10: the assignee may silence the pop-up of a customer's change of custom fields like any other notice.
  it('offers the notice of custom fields changed by the customer, on by default', () => {
    expect(notificationRows(undefined).find((row) => row.kind === 'CUSTOMER_FIELDS_CHANGED')).toEqual({ kind: 'CUSTOMER_FIELDS_CHANGED', locked: false, alerts: true });
  });
});

// ADR-0173 §2, §6, ADR-0191 §1: the hour of a maintenance, the draft of an alert and a request that is about to be due can be silenced like any other notice.
describe('the notices of Shirase and of Privacy in the profile', () => {
  it.each(['INCIDENT_DRAFTED', 'MAINTENANCE_DUE', 'PERSONAL_DATA_REQUEST_DUE', 'PERSONAL_DATA_ERASURE'])('offers %s on by default', (kind) => {
    expect(notificationRows(undefined).find((row) => row.kind === kind)).toEqual({ kind, locked: false, alerts: true });
  });

  it('puts them before the notices about the agent, a possible incident first', () => {
    expect(PROFILE_NOTIFICATION_KINDS.slice(-6)).toEqual(['INCIDENT_DRAFTED', 'MAINTENANCE_DUE', 'PERSONAL_DATA_REQUEST_DUE', 'PERSONAL_DATA_ERASURE', 'AGENT_RENAMED', 'AGENT_AVATAR_REMOVED']);
  });
});

describe('the Slack channel of the notification kinds (ADR-0140 §3)', () => {
  it('lists «Tickets de lo que sigo» first', () => {
    expect(PROFILE_NOTIFICATION_KINDS[0]).toBe('SUBSCRIPTION_TICKET');
    expect(notificationRows(undefined)[0]).toEqual({ kind: 'SUBSCRIPTION_TICKET', locked: false, alerts: true });
  });

  it('has Slack on only where the agent turned it on', () => {
    const notifications = { CUSTOMER_MESSAGE: { SLACK: true }, SLA_AT_RISK: { SLACK: false }, SLA_BREACHED: { SLACK: true } };
    expect(alsoOnSlack('CUSTOMER_MESSAGE', notifications)).toBe(true);
    expect(alsoOnSlack('SLA_BREACHED', notifications)).toBe(true);
    expect(alsoOnSlack('SLA_AT_RISK', notifications)).toBe(false);
    expect(alsoOnSlack('TICKET_ASSIGNED', notifications)).toBe(false);
    expect(alsoOnSlack('TICKET_ASSIGNED', undefined)).toBe(false);
  });
});
