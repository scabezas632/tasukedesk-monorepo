/**
 * ADR-0054 §2: the manifest each organization creates its own Slack app from («Create an app › From a manifest»), shown in the «Instalación» page. It asks for
 * what the pilot needs and nothing else: threads in the channels the bot was invited to, buttons and modals over Socket Mode, the messages of those channels
 * and the e-mail of the user who acts (to map them to an agent). Left out on purpose: `chat:write.public`, `im:write`, `commands`, `reactions:*` and
 * `files:read`. Adding a scope means reinstalling the app in the workspace.
 *
 * ADR-0074 §7: the Home tab (the agent's personal inbox) and its `app_home_opened` event ask for no scope, so an existing app only edits its manifest.
 *
 * ADR-0140 §5: the Messages tab is on and read-only, where the direct messages of the notices arrive. It asks for no scope and no event (`im:write` stays out:
 * the message goes out with `chat.postMessage` to the user id; no `message.im`: nobody writes to the app), so an existing app only edits its manifest again.
 *
 * ADR-0077 §5 and §7 (path from ADR-0103 §1): an installation that enabled Slackbot adds `mcp:connect` and the `mcp_servers` block with
 * `slack_identity_auth`, which means editing the manifest of the existing app and reinstalling it, never a new app.
 */
/** ADR-0103 §1: the path of Slackbot's MCP gate on the installation's address (ADR-0077 §4 said `/mcp/slack`; the address routes only `/v1` to the API). */
export const SLACKBOT_MCP_PATH = '/v1/mcp/slack';

export function slackAppManifest(options: { readonly mcpServerUrl?: string | undefined } = {}): string {
  const { mcpServerUrl } = options;
  // ADR-0077 §5 and §7: Slackbot as the MCP client of the app, only for an installation that enabled it (`mcpClients`), with the URL filled in.
  const mcpScope = mcpServerUrl === undefined ? '' : '\n      - mcp:connect';
  const mcpServers = mcpServerUrl === undefined ? '' : `mcp_servers:\n  tasuke:\n    url: ${mcpServerUrl}\n    auth_type: slack_identity_auth\n`;
  return `display_information:
  name: Tasuke Desk
features:
  app_home:
    home_tab_enabled: true
    messages_tab_enabled: true
    messages_tab_read_only_enabled: true
  bot_user:
    display_name: Tasuke Desk
    always_online: true
oauth_config:
  scopes:
    bot:
      - chat:write
      - channels:read
      - groups:read
      - channels:history
      - groups:history
      - users:read
      - users:read.email${mcpScope}
${mcpServers}settings:
  event_subscriptions:
    bot_events:
      - message.channels
      - message.groups
      - app_home_opened
  interactivity:
    is_enabled: true
  socket_mode_enabled: true
  org_deploy_enabled: false
  token_rotation_enabled: false
`;
}

/** The manifest without the MCP server: what every installation creates its app from. */
export const SLACK_APP_MANIFEST = slackAppManifest();
