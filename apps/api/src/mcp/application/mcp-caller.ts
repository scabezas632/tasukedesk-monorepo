import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';

/** Who calls a tool, as the gate established it: the agent, the client and, through OAuth, the scopes of the token (absent for Slackbot, which has none). */
export interface McpCaller {
  readonly actor: ActorRef;
  readonly client: McpClientId;
  readonly scopes?: readonly string[] | undefined;
}
