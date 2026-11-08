import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../config/env.js';
import { parsePublicUrlEnv } from '../../config/public-url.config.js';

/** ADR-0103 §5, plan B: a pre-registered public client id for the Claude entry, typed in Claude's advanced settings. */
export const MCP_CLAUDE_CLIENT_ID_VARIABLE = 'MCP_CLAUDE_CLIENT_ID';

export interface McpAuthorizationConfig {
  /** Single mode: the organization's address (`PUBLIC_URL`, ADR-0103 §9). Absent: the authorization server does not exist there (its issuer has no name). */
  readonly publicUrl?: string;
  /** Plan B (ADR-0103 §5): absent, only the client metadata documents of the closed list enter. */
  readonly claudeClientId?: string;
}

/** A client id is printable ASCII without spaces, 1 to 255 characters (RFC 6749 Appendix A.1, narrowed). */
const CLIENT_ID = /^[\x21-\x7e]{1,255}$/;

/** Optional values; a bad one fails the boot naming the variable only. */
export function parseMcpAuthorizationEnv(env: NodeJS.ProcessEnv): McpAuthorizationConfig {
  const publicUrl = parsePublicUrlEnv(env);
  const claudeClientId = env[MCP_CLAUDE_CLIENT_ID_VARIABLE]?.trim() ?? '';
  if (claudeClientId !== '' && !CLIENT_ID.test(claudeClientId)) throw new InvalidEnvironmentError([MCP_CLAUDE_CLIENT_ID_VARIABLE]);
  return { ...(publicUrl !== undefined && { publicUrl }), ...(claudeClientId !== '' && { claudeClientId }) };
}

export const mcpAuthorizationConfig = registerAs('mcpAuthorization', (): McpAuthorizationConfig => parseMcpAuthorizationEnv(process.env));
