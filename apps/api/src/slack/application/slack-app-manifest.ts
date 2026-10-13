/**
 * ADR-0054 §2: the manifest each organization creates its own Slack app from («Create an app › From a manifest»), shown in the «Instalación» page. It asks for
 * what the pilot needs and nothing else: threads in the channels the bot was invited to, buttons and modals over Socket Mode, the messages of those channels
 * and the e-mail of the user who acts (to map them to an agent). Left out on purpose: `chat:write.public`, `im:write`, `commands`, `reactions:*` and
 * `files:read`. Adding a scope means reinstalling the app in the workspace.
 */
export const SLACK_APP_MANIFEST = `display_information:
  name: Tasuke Desk
features:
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
      - users:read.email
settings:
  event_subscriptions:
    bot_events:
      - message.channels
      - message.groups
  interactivity:
    is_enabled: true
  socket_mode_enabled: true
  org_deploy_enabled: false
  token_rotation_enabled: false
`;
