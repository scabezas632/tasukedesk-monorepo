import { describe, expect, it } from 'vitest';
import { chooseSlackChannelRequestSchema, connectSlackAppRequestSchema, setSlackSigningSecretRequestSchema, slackAppSchema } from '../index.js';

describe('Slack app contracts (ADR-0054 §3)', () => {
  it('takes the two tokens and nothing else', () => {
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'xapp-1' }).success).toBe(true);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1' }).success).toBe(false);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'xapp-1', signingSecret: 's' }).success).toBe(false);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'x'.repeat(256) }).success).toBe(false);
  });

  it('says whether a signing secret is saved, as a flag only (ADR-0077 §5)', () => {
    const view = { connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, connectedAt: '2026-10-13T12:00:00.000Z', sealingAvailable: true, manifest: 'm' };
    expect(slackAppSchema.parse({ ...view, signingSecretSaved: true }).signingSecretSaved).toBe(true);
    expect(slackAppSchema.safeParse(view).success).toBe(false);
    expect(Object.keys(slackAppSchema.parse({ ...view, signingSecretSaved: true, signingSecret: 'a'.repeat(32) }))).not.toContain('signingSecret');
  });

  it('never answers a token: one passed in is stripped', () => {
    const parsed = slackAppSchema.parse({ connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, connectedAt: '2026-10-13T12:00:00.000Z', sealingAvailable: true, signingSecretSaved: false, manifest: 'm', botToken: 'xoxb-1' });
    expect(Object.keys(parsed)).not.toContain('botToken');
    expect(JSON.stringify(parsed)).not.toContain('xoxb');
  });
});

describe('Slack signing secret contract (ADR-0077 §5)', () => {
  it('takes the signing secret and nothing else', () => {
    expect(setSlackSigningSecretRequestSchema.safeParse({ signingSecret: '0123456789abcdef0123456789abcdef' }).success).toBe(true);
    expect(setSlackSigningSecretRequestSchema.safeParse({}).success).toBe(false);
    expect(setSlackSigningSecretRequestSchema.safeParse({ signingSecret: '' }).success).toBe(false);
    expect(setSlackSigningSecretRequestSchema.safeParse({ signingSecret: 'a'.repeat(256) }).success).toBe(false);
    expect(setSlackSigningSecretRequestSchema.safeParse({ signingSecret: 'abc', botToken: 'xoxb-1' }).success).toBe(false);
  });
});

describe('Slack channel contracts', () => {
  it('chooses a channel by id, or none with null, and nothing else', () => {
    expect(chooseSlackChannelRequestSchema.safeParse({ channelId: 'C0SUPPORT' }).success).toBe(true);
    expect(chooseSlackChannelRequestSchema.safeParse({ channelId: null }).success).toBe(true);
    expect(chooseSlackChannelRequestSchema.safeParse({}).success).toBe(false);
    expect(chooseSlackChannelRequestSchema.safeParse({ channelId: 'C0SUPPORT', external: false }).success).toBe(false);
  });
});
