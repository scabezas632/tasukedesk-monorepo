import { describe, expect, it } from 'vitest';
import { SLACK_APP_MANIFEST, slackAppManifest } from '../slack-app-manifest.js';

/** The lines of a YAML list under `key` (two-space indentation, `- item`), as written. */
function listUnder(manifest: string, key: string): string[] {
  const lines = manifest.split('\n');
  const start = lines.findIndex((line) => line.trim() === `${key}:`);
  if (start === -1) return [];
  const indent = (lines[start] ?? '').search(/\S/);
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') continue;
    if (line.search(/\S/) <= indent) break;
    const item = /^\s*- (\S+)$/.exec(line);
    if (item?.[1] !== undefined) items.push(item[1]);
  }
  return items;
}

/** ADR-0054 §2: the app is created from Tasuke's manifest, which asks for exactly what the pilot needs and nothing else. */
describe('the Slack app manifest', () => {
  it('asks for exactly the bot scopes of ADR-0054 §2', () => {
    expect(listUnder(SLACK_APP_MANIFEST, 'bot')).toEqual(['chat:write', 'channels:read', 'groups:read', 'channels:history', 'groups:history', 'users:read', 'users:read.email']);
  });

  it('subscribes to the messages of the channels where the bot is and to the opening of the Home tab, and nothing else', () => {
    expect(listUnder(SLACK_APP_MANIFEST, 'bot_events')).toEqual(['message.channels', 'message.groups', 'app_home_opened']);
  });

  /** ADR-0074 §7, ADR-0140 §5: the Home tab is the agent's personal inbox; the Messages tab is on and read-only, for the direct messages of the notices (no `message.im`, nobody writes to the app). */
  it('turns on the Home tab and the read-only Messages tab', () => {
    expect(SLACK_APP_MANIFEST).toMatch(/^ {2}app_home:\n {4}home_tab_enabled: true\n {4}messages_tab_enabled: true\n {4}messages_tab_read_only_enabled: true$/m);
  });

  it('adds no scope and no event for the Messages tab (im:write stays out: the message goes out with chat.postMessage to the user id)', () => {
    expect(listUnder(SLACK_APP_MANIFEST, 'bot')).not.toContain('im:write');
    expect(SLACK_APP_MANIFEST).not.toContain('message.im');
    expect(listUnder(SLACK_APP_MANIFEST, 'bot_events')).toEqual(['message.channels', 'message.groups', 'app_home_opened']);
  });

  it('turns on Socket Mode and interactivity, without org-wide deploy or token rotation', () => {
    expect(SLACK_APP_MANIFEST).toMatch(/^ {2}socket_mode_enabled: true$/m);
    expect(SLACK_APP_MANIFEST).toMatch(/^ {4}is_enabled: true$/m);
    expect(SLACK_APP_MANIFEST).toMatch(/^ {2}org_deploy_enabled: false$/m);
    expect(SLACK_APP_MANIFEST).toMatch(/^ {2}token_rotation_enabled: false$/m);
  });

  it.each(['chat:write.public', 'im:write', 'im:history', 'assistant:write', 'mcp:connect', 'commands', 'reactions:', 'files:read', 'request_url'])('leaves out %s on purpose', (excluded) => {
    expect(SLACK_APP_MANIFEST).not.toContain(excluded);
  });
});

/** ADR-0077 §5 and §7: Slackbot as an MCP client of the app, declared only for an installation that enabled it. */
describe('the Slack app manifest with the MCP server', () => {
  const manifest = slackAppManifest({ mcpServerUrl: 'https://desk.example.com/v1/mcp/slack' });

  it('asks for mcp:connect on top of the scopes of ADR-0054 §2', () => {
    expect(listUnder(manifest, 'bot')).toEqual(['chat:write', 'channels:read', 'groups:read', 'channels:history', 'groups:history', 'users:read', 'users:read.email', 'mcp:connect']);
  });

  it('declares the server at /v1/mcp/slack with slack_identity_auth', () => {
    expect(manifest).toMatch(/^mcp_servers:\n {2}tasuke:\n {4}url: https:\/\/desk\.example\.com\/v1\/mcp\/slack\n {4}auth_type: slack_identity_auth$/m);
  });

  it('is the plain manifest without it', () => {
    expect(slackAppManifest()).toBe(SLACK_APP_MANIFEST);
    expect(SLACK_APP_MANIFEST).not.toContain('mcp');
  });
});
