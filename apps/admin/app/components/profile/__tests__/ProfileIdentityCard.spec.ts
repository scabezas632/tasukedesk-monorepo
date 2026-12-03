// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { AgentProfile } from '@tasuke/sdk';
import { agentHueOf } from '../../../utils/agent-hue';
import ProfileIdentityCard from '../ProfileIdentityCard.vue';

const AGENT = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: AGENT,
  displayName: 'Ana Rivas',
  displayNameProvider: 'workspace',
  email: 'ana@example.com',
  avatar: null,
  identities: [{ provider: 'workspace', providerDisplayName: 'Google Workspace', kind: 'GOOGLE_WORKSPACE', accountManagementUrl: 'https://myaccount.google.com', current: true }],
  preferences: { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} },
  ...over,
});
const markOf = (of: AgentProfile) => mount(ProfileIdentityCard, { props: { profile: of } }).get('[data-part="profile-avatar"]');

// ADR-0102 §2.6: without an image, the profile shows the agent's initials in the tone of their id, the same tone as in every list.
describe('the picture of «Mi perfil»', () => {
  it('shows the large initials of the agent in the tone of their id when they have no image', () => {
    const mark = markOf(profile());
    expect(mark.attributes('data-initials')).toBe('AR');
    expect(mark.classes()).toContain('agent-mark--large');
    expect(mark.attributes('data-hue')).toBe(agentHueOf(AGENT));
  });

  it('shows their image as it is, with no tone, when they have one', () => {
    const mark = markOf(profile({ avatar: { version: 2, url64: '', url256: '' } }));
    expect(mark.get('img').attributes('src')).toBe(`/api/agents/${AGENT}/avatar?size=256&v=2`);
    expect(mark.attributes('data-hue')).toBeUndefined();
  });
});
