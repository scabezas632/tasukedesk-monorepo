import { describe, expect, it } from 'vitest';
import { chooseSlackChannelRequestSchema, connectSlackAppRequestSchema, slackAppSchema } from '../index.js';

describe('Slack app contracts (ADR-0054 §3)', () => {
  it('takes the two tokens and nothing else', () => {
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'xapp-1' }).success).toBe(true);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1' }).success).toBe(false);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'xapp-1', signingSecret: 's' }).success).toBe(false);
    expect(connectSlackAppRequestSchema.safeParse({ botToken: 'xoxb-1', appToken: 'x'.repeat(256) }).success).toBe(false);
  });

  it('never answers a token: one passed in is stripped', () => {
    const parsed = slackAppSchema.parse({ connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, connectedAt: '2026-10-13T12:00:00.000Z', sealingAvailable: true, manifest: 'm', botToken: 'xoxb-1' });
    expect(Object.keys(parsed)).not.toContain('botToken');
    expect(JSON.stringify(parsed)).not.toContain('xoxb');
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
