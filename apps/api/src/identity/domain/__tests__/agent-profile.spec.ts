import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Agent, isValidDisplayName, truncateDisplayName } from '../agent.js';
import { avatarImageTypeOf } from '../agent-avatar.js';
import { DEFAULT_AGENT_PREFERENCES, restorePreferences } from '../agent-preferences.js';
import { CurrentSessionIdentityCannotBeUnlinkedError, InvalidAgentPreferencesError, LastIdentityCannotBeUnlinkedError } from '../agent-profile.errors.js';
import { IdentityNotLinkedError, InvalidAgentDataError } from '../identity.errors.js';

const ADMIN = '00000000-0000-7000-8000-0000000000ad';

describe('Agent profile (ADR-0102)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const registered = (): Agent => {
    const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'ada@example.test' }, ctx));
    agent.acknowledgeEvents(agent.peekEvents());
    return agent;
  };
  const events = (agent: Agent) => agent.peekEvents().map((e) => [e.type, e.payload]);
  const quiet = (agent: Agent): Agent => {
    agent.acknowledgeEvents(agent.peekEvents());
    return agent;
  };

  describe('defaults and stored documents', () => {
    it('starts without an avatar and with the explicit default preferences', () => {
      expect(registered().toSnapshot()).toMatchObject({ avatar: null, preferences: DEFAULT_AGENT_PREFERENCES });
      expect(DEFAULT_AGENT_PREFERENCES).toEqual({
        theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {},
      });
    });

    it('reads a snapshot stored before the profile existed with the defaults', () => {
      const { id, version, displayName, email, active, tenantAdmin, identities, memberships } = registered().toSnapshot();
      expect(Agent.fromSnapshot({ id, version, displayName, email, active, tenantAdmin, identities, memberships }).toSnapshot()).toMatchObject({ avatar: null, preferences: DEFAULT_AGENT_PREFERENCES });
    });

    it('restores stored preferences leniently: a value it no longer knows reads as its default, never as an error', () => {
      expect(restorePreferences(undefined)).toEqual(DEFAULT_AGENT_PREFERENCES);
      expect(restorePreferences({ slaTimeFormat: 'sundial' })).toEqual(DEFAULT_AGENT_PREFERENCES);
      expect(restorePreferences({ theme: 'dark', locale: 'fr', timeZone: 'Mars/Olympus', inboxLayout: 'kanban', slaTimeFormat: 'both', notifications: { CUSTOMER_MESSAGE: { PANEL: false }, GONE_KIND: { PANEL: false } } })).toEqual({
        ...DEFAULT_AGENT_PREFERENCES, theme: 'dark', inboxLayout: 'kanban', slaTimeFormat: 'both', notifications: { CUSTOMER_MESSAGE: { PANEL: false } },
      });
    });

    it('restores the kinds turned on in Slack and reads a stored Slack "off", or an e-mail choice, as the default', () => {
      expect(restorePreferences({ notifications: { CUSTOMER_MESSAGE: { SLACK: true, EMAIL: false }, SLA_BREACHED: { SLACK: true, PANEL: false }, ESCALATION_OPENED: { SLACK: false } } }).notifications).toEqual({
        CUSTOMER_MESSAGE: { SLACK: true },
        SLA_BREACHED: { SLACK: true },
      });
    });
  });

  describe('avatar', () => {
    it('changes the avatar with a new version each time, recording ids and the version only', () => {
      const agent = registered();
      const first = expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      expect(first.version).toBe(1);
      const second = expectOk(agent.changeAvatar({ kind: 'PROVIDER', provider: 'acme-sso' }, ctx));
      expect(second.version).toBe(2);
      expect(agent.toSnapshot().avatar).toEqual({ version: 2, storageId: expect.any(String) });
      expect(events(agent)).toEqual([
        ['identity.agent-avatar-changed', { agentId: agent.id, avatarVersion: 1, source: 'UPLOAD' }],
        ['identity.agent-avatar-changed', { agentId: agent.id, avatarVersion: 2, source: 'PROVIDER', provider: 'acme-sso' }],
      ]);
    });

    it('never reuses the version of a removed avatar (the URL carries it and is cached for long)', () => {
      const agent = Agent.fromSnapshot({ ...registered().toSnapshot(), version: 7, avatar: { version: 9 } });
      expectOk(agent.removeAvatar(ctx));
      expect(expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx)).version).toBe(10);
      const later = Agent.fromSnapshot({ ...agent.toSnapshot(), version: 12 });
      expect(expectOk(later.changeAvatar({ kind: 'UPLOAD' }, ctx)).version).toBe(13);
    });

    it('removes its own avatar, answering what was removed; removing nothing records nothing', () => {
      const agent = registered();
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      quiet(agent);
      expect(expectOk(agent.removeAvatar(ctx)).unwrap()).toEqual({ version: 1, storageId: expect.any(String) });
      expect(agent.toSnapshot().avatar).toBeNull();
      expect(events(agent)).toEqual([['identity.agent-avatar-removed', { agentId: agent.id, avatarVersion: 1 }]]);
      quiet(agent);
      expect(expectOk(agent.removeAvatar(ctx)).isNone()).toBe(true);
      expect(events(agent)).toEqual([]);
    });

    it('records the reason and the admin when an administrator removes it', () => {
      const agent = registered();
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      quiet(agent);
      expectOk(agent.removeAvatar(ctx, { removedBy: ADMIN, reason: 'INAPPROPRIATE' }));
      expect(events(agent)).toEqual([['identity.agent-avatar-removed', { agentId: agent.id, avatarVersion: 1, reason: 'INAPPROPRIATE', removedBy: ADMIN }]]);
    });

    it.each([
      ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0], 'png'],
      ['JPEG', [0xff, 0xd8, 0xff, 0xe0, 0, 0], 'jpeg'],
      ['WebP', [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0], 'webp'],
    ])('detects a %s image by its bytes', (_, bytes, type) => {
      expect(avatarImageTypeOf(Uint8Array.from(bytes)).unwrap()).toBe(type);
    });

    it.each([
      ['GIF', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
      ['SVG', [...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">')]],
      ['HEIC', [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]],
      ['RIFF that is not WebP', [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20]],
      ['empty file', []],
    ])('refuses a %s', (_, bytes) => {
      expect(avatarImageTypeOf(Uint8Array.from(bytes)).isNone()).toBe(true);
    });
  });

  describe('rename', () => {
    it('renames by an administrator, recording who but never the name', () => {
      const agent = registered();
      expectOk(agent.rename(' Ada Lovelace ', { renamedBy: ADMIN }, ctx));
      expect(agent.toSnapshot().displayName).toBe('Ada Lovelace');
      expect(events(agent)).toEqual([['identity.agent-renamed', { agentId: agent.id, renamedBy: ADMIN }]]);
      expect(JSON.stringify(agent.peekEvents())).not.toMatch(/lovelace/i);
    });

    it('renames from a provider sign-in, naming the provider', () => {
      const agent = registered();
      expectOk(agent.rename('Ada L.', { provider: 'acme-sso' }, ctx));
      expect(events(agent)).toEqual([['identity.agent-renamed', { agentId: agent.id, provider: 'acme-sso' }]]);
    });

    it('records nothing when the name does not change', () => {
      const agent = registered();
      expectOk(agent.rename('Ada', { renamedBy: ADMIN }, ctx));
      expect(events(agent)).toEqual([]);
    });

    it.each([
      ['a blank name', '   '],
      ['a name over 255 characters', 'a'.repeat(256)],
      ['a control character', 'Ada\u0007'],
      ['a line break', 'Ada\nLovelace'],
      ['a C1 control character', 'Ada\u0085'],
      ['a right-to-left override (U+202E)', 'Ada\u202Eecalevol'],
      ['a bidi isolate (U+2066)', 'Ada\u2066Lovelace'],
      ['a zero-width space (U+200B)', 'Ada\u200BLovelace'],
      ['a left-to-right mark (U+200E)', 'Ada\u200ELovelace'],
      ['an Arabic letter mark (U+061C)', 'Ada\u061CLovelace'],
      ['a left-to-right embedding (U+202A)', 'Ada\u202ALovelace'],
      ['a pop directional isolate (U+2069)', 'Ada\u2069Lovelace'],
      ['a word joiner (U+2060)', 'Ada\u2060Lovelace'],
      ['a byte order mark inside the name (U+FEFF; trim drops one at either end)', 'Ada\uFEFFLovelace'],
    ])('refuses %s and keeps the name', (_, name) => {
      const agent = registered();
      expect(expectErr(agent.rename(name, { renamedBy: ADMIN }, ctx), InvalidAgentDataError).field).toBe('displayName');
      expect(agent.toSnapshot().displayName).toBe('Ada');
      expect(events(agent)).toEqual([]);
    });
  });

  describe('display name at registration (ADR-0102 §3: the same rule as a rename)', () => {
    const IDENTITY = { provider: 'acme-sso', subject: 'subject-1' };
    it.each([
      ['a control character', 'Ada\u0007'],
      ['a line break', 'Ada\nLovelace'],
      ['a C1 control character', 'Ada\u0085'],
      ['a right-to-left override (U+202E)', 'Ada\u202Eecalevol'],
      ['a zero-width space (U+200B)', 'Ada\u200BLovelace'],
      ['a byte order mark inside the name (U+FEFF)', 'Ada\uFEFFLovelace'],
      ['a lone high surrogate', 'Ada\uD83D'],
      ['a lone low surrogate', 'Ada\uDE00Lovelace'],
    ])('refuses to register or provision an agent whose name holds %s', (_, name) => {
      expect(expectErr(Agent.register({ displayName: name }, ctx), InvalidAgentDataError).field).toBe('displayName');
      expect(expectErr(Agent.provision({ displayName: name, identity: IDENTITY }, ctx), InvalidAgentDataError).field).toBe('displayName');
    });

    it('still registers a name with letters of any script and inner spaces', () => {
      expect(expectOk(Agent.register({ displayName: '  José Ñúñez 李  ' }, ctx)).toSnapshot().displayName).toBe('José Ñúñez 李');
    });
  });

  // One grapheme longer than the cap (a letter with hundreds of combining marks) is cut on a code point, never emptied.
  describe('truncateDisplayName', () => {
    it('cuts a single grapheme over the cap on a code point boundary instead of emptying the name', () => {
      const cut = truncateDisplayName(`a${'\u0301'.repeat(300)}`);
      expect(cut).toHaveLength(255);
      expect(cut.startsWith('a\u0301')).toBe(true);
    });

    it('never splits a surrogate pair in that cut', () => {
      // U+1D167 is an astral combining mark: still the same grapheme, two code units at positions 254-255.
      const cut = truncateDisplayName(`a${'\u0301'.repeat(253)}\u{1D167}${'\u0301'.repeat(10)}`);
      expect(cut).toHaveLength(254);
      expect(isValidDisplayName(cut)).toBe(true);
    });
  });

  describe('display names that must stay valid (only spoofing invisibles are refused)', () => {
    it.each([
      ['a zero-width non-joiner in Persian (U+200C)', 'می\u200Cخواهم'],
      ['an emoji zero-width joiner sequence (U+200D)', 'Ada \u{1F469}\u200D\u{1F4BB}'],
      ['a soft hyphen (U+00AD)', 'Ada Love\u00ADlace'],
      ['a Devanagari conjunct with a zero-width joiner', 'क्\u200Dष'],
    ])('accepts %s at registration, provisioning and rename', (_, name) => {
      expect(expectOk(Agent.register({ displayName: name }, ctx)).toSnapshot().displayName).toBe(name);
      expect(expectOk(Agent.provision({ displayName: name, identity: { provider: 'acme-sso', subject: 'subject-1' } }, ctx)).toSnapshot().displayName).toBe(name);
      const agent = registered();
      expectOk(agent.rename(name, { renamedBy: ADMIN }, ctx));
      expect(agent.toSnapshot().displayName).toBe(name);
    });
  });

  describe('erasure on deactivation (ADR-0102 §9.2)', () => {
    const deactivatedWithProfile = (): Agent => {
      const agent = registered();
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      expectOk(agent.updatePreferences({ theme: 'dark', timeZone: 'America/Santiago', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } }, ctx));
      expectOk(agent.deactivate(ctx));
      return quiet(agent);
    };

    it('takes the image away and resets every preference, recording the version and the keys only', () => {
      const agent = deactivatedWithProfile();
      const erased = expectOk(agent.eraseProfile(ctx));
      expect(erased.unwrap()).toEqual({ version: 1, storageId: expect.any(String) });
      expect(agent.toSnapshot()).toMatchObject({ avatar: null, preferences: DEFAULT_AGENT_PREFERENCES, displayName: 'Ada' });
      expect(events(agent)).toEqual([
        ['identity.agent-avatar-removed', { agentId: agent.id, avatarVersion: 1 }],
        ['identity.agent-preferences-updated', { agentId: agent.id, keys: ['theme', 'timeZone', 'notifications'] }],
      ]);
      expect(JSON.stringify(agent.peekEvents())).not.toMatch(/santiago|dark/i);
    });

    it('erases nothing and records nothing a second time (an event delivered again)', () => {
      const agent = deactivatedWithProfile();
      expectOk(agent.eraseProfile(ctx));
      quiet(agent);
      expect(expectOk(agent.eraseProfile(ctx)).isNone()).toBe(true);
      expect(events(agent)).toEqual([]);
    });

    it('erases the image and the preferences when the agent is reactivated before the erasure ran: it comes back with initials and default preferences', () => {
      const agent = deactivatedWithProfile();
      const erased = expectOk(agent.reactivate(ctx));
      expect(erased.unwrap()).toEqual({ version: 1, storageId: expect.any(String) });
      expect(agent.toSnapshot()).toMatchObject({ active: true, avatar: null, preferences: DEFAULT_AGENT_PREFERENCES, displayName: 'Ada' });
      expect(events(agent)).toEqual([
        ['identity.agent-avatar-removed', { agentId: agent.id, avatarVersion: 1 }],
        ['identity.agent-preferences-updated', { agentId: agent.id, keys: ['theme', 'timeZone', 'notifications'] }],
        ['identity.agent-reactivated', { agentId: agent.id }],
      ]);
      expect(JSON.stringify(agent.peekEvents())).not.toMatch(/santiago|dark/i);
    });

    it('records the reactivation only when the erasure already ran', () => {
      const agent = deactivatedWithProfile();
      expectOk(agent.eraseProfile(ctx));
      quiet(agent);
      expect(expectOk(agent.reactivate(ctx)).isNone()).toBe(true);
      expect(events(agent)).toEqual([['identity.agent-reactivated', { agentId: agent.id }]]);
    });

    it('reactivating an active agent erases nothing and records nothing', () => {
      const agent = registered();
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      quiet(agent);
      expect(expectOk(agent.reactivate(ctx)).isNone()).toBe(true);
      expect(agent.toSnapshot().avatar).toEqual({ version: 1, storageId: expect.any(String) });
      expect(events(agent)).toEqual([]);
    });

    it('leaves an agent that is active again alone: what it chose after the reactivation is its own', () => {
      const agent = deactivatedWithProfile();
      expectOk(agent.reactivate(ctx));
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      expectOk(agent.updatePreferences({ theme: 'dark' }, ctx));
      quiet(agent);
      expect(expectOk(agent.eraseProfile(ctx)).isNone()).toBe(true);
      expect(agent.toSnapshot()).toMatchObject({ avatar: { version: expect.any(Number) }, preferences: { theme: 'dark' } });
      expect(events(agent)).toEqual([]);
    });
  });

  describe('preferences', () => {
    it('merges a partial update, recording the changed keys only (never their values)', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ theme: 'dark', timeZone: 'America/Santiago', inboxDensity: 'comfortable' }, ctx));
      expect(agent.toSnapshot().preferences).toEqual({ ...DEFAULT_AGENT_PREFERENCES, theme: 'dark', timeZone: 'America/Santiago' });
      expect(events(agent)).toEqual([['identity.agent-preferences-updated', { agentId: agent.id, keys: ['theme', 'timeZone'] }]]);
      expect(JSON.stringify(agent.peekEvents())).not.toMatch(/santiago|dark/i);
    });

    it('accepts every documented value and clears the optional ones with null', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ theme: 'light', locale: 'en', timeZone: 'Europe/Madrid', inboxDensity: 'compact', inboxLayout: 'kanban', initialView: 'unassigned', slaTimeFormat: 'dateTime' }, ctx));
      expect(agent.toSnapshot().preferences).toMatchObject({ theme: 'light', locale: 'en', timeZone: 'Europe/Madrid', inboxDensity: 'compact', inboxLayout: 'kanban', initialView: 'unassigned', slaTimeFormat: 'dateTime' });
      for (const format of ['auto', 'both', 'relative'] as const) {
        expectOk(agent.updatePreferences({ slaTimeFormat: format }, ctx));
        expect(agent.toSnapshot().preferences.slaTimeFormat).toBe(format);
      }
      expectOk(agent.updatePreferences({ locale: null, timeZone: null, initialView: null }, ctx));
      expect(agent.toSnapshot().preferences).toMatchObject({ locale: null, timeZone: null, initialView: null });
    });

    it('records nothing when no value changes', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ theme: 'system', notifications: { CUSTOMER_MESSAGE: { PANEL: true } } }, ctx));
      expect(events(agent)).toEqual([]);
    });

    it('keeps the "also alert" choice per notification kind on the panel, merging kinds', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ notifications: { CUSTOMER_MESSAGE: { PANEL: false }, ESCALATION_OPENED: { PANEL: false } } }, ctx));
      expectOk(agent.updatePreferences({ notifications: { ESCALATION_OPENED: { PANEL: true } } }, ctx));
      expect(agent.toSnapshot().preferences.notifications).toEqual({ CUSTOMER_MESSAGE: { PANEL: false } });
      expect(events(agent).map(([, payload]) => payload)).toEqual([
        { agentId: agent.id, keys: ['notifications'] },
        { agentId: agent.id, keys: ['notifications'] },
      ]);
    });

    it('lets escalations be silenced (they stay in the bell) but never an SLA breach or a direct assignment', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ notifications: { ESCALATION_ASSIGNED: { PANEL: false } } }, ctx));
      for (const kind of ['SLA_BREACHED', 'TICKET_ASSIGNED']) {
        expect(expectErr(agent.updatePreferences({ notifications: { [kind]: { PANEL: false } } }, ctx), InvalidAgentPreferencesError).problemField).toEqual({ field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' });
      }
      expectOk(agent.updatePreferences({ notifications: { SLA_BREACHED: { PANEL: true } } }, ctx));
      expect(agent.toSnapshot().preferences.notifications).toEqual({ ESCALATION_ASSIGNED: { PANEL: false } });
    });

    // ADR-0140 §3: Slack is off by default for every kind, so only a kind turned on in Slack is kept; turning it off again leaves nothing stored.
    it('keeps Slack off by default and stores only the kinds turned on in Slack, beside the panel choices', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ notifications: { CUSTOMER_MESSAGE: { PANEL: false, SLACK: true }, ESCALATION_OPENED: { SLACK: false } } }, ctx));
      expect(agent.toSnapshot().preferences.notifications).toEqual({ CUSTOMER_MESSAGE: { PANEL: false, SLACK: true } });
      expectOk(agent.updatePreferences({ notifications: { CUSTOMER_MESSAGE: { SLACK: false } } }, ctx));
      expect(agent.toSnapshot().preferences.notifications).toEqual({ CUSTOMER_MESSAGE: { PANEL: false } });
      expect(events(agent).map(([, payload]) => payload)).toEqual([
        { agentId: agent.id, keys: ['notifications'] },
        { agentId: agent.id, keys: ['notifications'] },
      ]);
    });

    // ADR-0140 §3: ADR-0102 §6.4 holds for the bell only; in Slack an SLA breach and a direct assignment turn on and off like any other kind.
    it('lets an SLA breach and a direct assignment be turned off in Slack while they stay unsilenceable in the panel', () => {
      const agent = registered();
      expectOk(agent.updatePreferences({ notifications: { SLA_BREACHED: { SLACK: true }, TICKET_ASSIGNED: { SLACK: true } } }, ctx));
      expectOk(agent.updatePreferences({ notifications: { TICKET_ASSIGNED: { SLACK: false } } }, ctx));
      expect(agent.toSnapshot().preferences.notifications).toEqual({ SLA_BREACHED: { SLACK: true } });
      expect(expectErr(agent.updatePreferences({ notifications: { SLA_BREACHED: { PANEL: false } } }, ctx), InvalidAgentPreferencesError).problemField).toEqual({ field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' });
    });

    // §6.3: the bell is never off. There is no switch for every notice at once, under any name or shape: only one kind and one channel at a time.
    it.each([
      ['notifications turned off as a whole', { notifications: false }, 'notifications', 'UNKNOWN_VALUE'],
      ['notifications emptied as null', { notifications: null }, 'notifications', 'UNKNOWN_VALUE'],
      ['a channel turned off for every kind', { notifications: { PANEL: false } }, 'notifications', 'UNKNOWN_NOTIFICATION_KIND'],
      ['a wildcard kind', { notifications: { '*': { PANEL: false } } }, 'notifications', 'UNKNOWN_NOTIFICATION_KIND'],
      ['an "all" kind', { notifications: { ALL: { PANEL: false } } }, 'notifications', 'UNKNOWN_NOTIFICATION_KIND'],
      ['a kind turned off on every channel at once', { notifications: { CUSTOMER_MESSAGE: false } }, 'notifications', 'UNKNOWN_VALUE'],
      ['a global switch beside the preferences', { notificationsEnabled: false }, 'preferences', 'UNKNOWN_PREFERENCE'],
      ['the bell itself', { bell: false }, 'preferences', 'UNKNOWN_PREFERENCE'],
    ])('never turns the bell off: refuses %s and changes nothing', (_, patch: Readonly<Record<string, unknown>>, field, reason) => {
      const agent = registered();
      expect(expectErr(agent.updatePreferences(patch, ctx), InvalidAgentPreferencesError).problemField).toEqual({ field, reason });
      expect(agent.toSnapshot().preferences.notifications).toEqual({});
      expect(events(agent)).toEqual([]);
    });

    it.each([
      ['an unknown theme', { theme: 'sepia' }, 'theme', 'UNKNOWN_VALUE'],
      ['an unsupported locale', { locale: 'fr' }, 'locale', 'UNKNOWN_VALUE'],
      ['an unknown time zone', { timeZone: 'Mars/Olympus' }, 'timeZone', 'UNKNOWN_VALUE'],
      ['a time zone that is not a text', { timeZone: 42 }, 'timeZone', 'UNKNOWN_VALUE'],
      ['an unknown density', { inboxDensity: 'cozy' }, 'inboxDensity', 'UNKNOWN_VALUE'],
      ['an unknown layout', { inboxLayout: 'calendar' }, 'inboxLayout', 'UNKNOWN_VALUE'],
      ['an unknown SLA time format', { slaTimeFormat: 'sundial' }, 'slaTimeFormat', 'UNKNOWN_VALUE'],
      ['a malformed view id', { initialView: 'a view with spaces' }, 'initialView', 'UNKNOWN_VALUE'],
      ['an unknown preference', { fontSize: 'large' }, 'preferences', 'UNKNOWN_PREFERENCE'],
      ['notifications that are not a map', { notifications: 'off' }, 'notifications', 'UNKNOWN_VALUE'],
      ['an unknown notification kind', { notifications: { NEWSLETTER: { PANEL: false } } }, 'notifications', 'UNKNOWN_NOTIFICATION_KIND'],
      ['a channel without a notifier yet', { notifications: { CUSTOMER_MESSAGE: { EMAIL: true } } }, 'notifications', 'UNAVAILABLE_NOTIFICATION_CHANNEL'],
      ['an unknown channel', { notifications: { CUSTOMER_MESSAGE: { PIGEON: true } } }, 'notifications', 'UNAVAILABLE_NOTIFICATION_CHANNEL'],
      ['a choice that is not a boolean', { notifications: { CUSTOMER_MESSAGE: { PANEL: 'no' } } }, 'notifications', 'UNKNOWN_VALUE'],
    ])('refuses %s, naming the field and never the value, and changes nothing', (_, patch, field, reason) => {
      const agent = registered();
      const error = expectErr(agent.updatePreferences({ theme: 'dark', ...patch }, ctx), InvalidAgentPreferencesError);
      expect(error.problemField).toEqual({ field, reason });
      expect(error.message).not.toMatch(/sepia|fr|Mars|cozy|calendar|sundial|spaces|fontSize|NEWSLETTER|PIGEON/);
      expect(agent.toSnapshot().preferences).toEqual(DEFAULT_AGENT_PREFERENCES);
      expect(events(agent)).toEqual([]);
    });
  });

  describe('unlinking an own identity (§4.5)', () => {
    const withIdentities = (...providers: string[]): Agent => {
      const agent = registered();
      for (const provider of providers) expectOk(agent.linkIdentity({ provider, subject: `${provider}-sub` }, ctx));
      return quiet(agent);
    };
    const current = { provider: 'google', subject: 'google-sub' };
    const active = new Set(['google', 'acme-sso', 'legacy-bridge']);

    it('unlinks an identity of another provider, answering what it removed', () => {
      const agent = withIdentities('google', 'acme-sso');
      expect(expectOk(agent.unlinkOwnIdentity('acme-sso', { current, activeProviders: active }, ctx))).toEqual([{ provider: 'acme-sso', subject: 'acme-sso-sub' }]);
      expect(agent.toSnapshot().identities).toEqual([current]);
      expect(events(agent)).toEqual([['identity.identity-unlinked', { agentId: agent.id, provider: 'acme-sso' }]]);
    });

    it('never unlinks the identity of the current session', () => {
      const agent = withIdentities('google', 'acme-sso');
      expectErr(agent.unlinkOwnIdentity('google', { current, activeProviders: active }, ctx), CurrentSessionIdentityCannotBeUnlinkedError);
      expect(agent.toSnapshot().identities).toHaveLength(2);
    });

    it('never unlinks the last identity', () => {
      const agent = withIdentities('acme-sso');
      expectErr(agent.unlinkOwnIdentity('acme-sso', { current, activeProviders: active }, ctx), LastIdentityCannotBeUnlinkedError);
      expect(events(agent)).toEqual([]);
    });

    it('never leaves the agent without an identity in an active provider', () => {
      const agent = withIdentities('acme-sso', 'retired-sso');
      const sessionAtRetired = { provider: 'retired-sso', subject: 'retired-sso-sub' };
      expectErr(agent.unlinkOwnIdentity('acme-sso', { current: sessionAtRetired, activeProviders: active }, ctx), LastIdentityCannotBeUnlinkedError);
      expect(agent.toSnapshot().identities).toHaveLength(2);
    });

    it('answers IdentityNotLinkedError for a provider the agent holds no identity at', () => {
      expectErr(withIdentities('google', 'acme-sso').unlinkOwnIdentity('other', { current, activeProviders: active }, ctx), IdentityNotLinkedError);
    });
  });
});
