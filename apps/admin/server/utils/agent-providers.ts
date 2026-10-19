import { z } from 'zod';
import { CODE_FLOW_PROVIDER_KINDS, PROVIDER_SLUG } from '../../shared/utils/agent-invitation-bounds';

/** The code-flow kinds under the name the BFF's own modules import; the one definition lives in `shared/utils/agent-invitation-bounds`, which the client reads too. */
export const CODE_FLOW_KINDS = CODE_FLOW_PROVIDER_KINDS;

const VARIABLE = 'NUXT_AGENT_PROVIDERS';

/** HTTPS, or plain http for a provider on this machine (local development and CI). */
export const isAllowedSsoUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (username !== '' || password !== '') return false;
  return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'));
};

/** Matches the slug of the provider in the API (an entry of `AGENT_IDENTITY_PROVIDERS`, or one the organization configured). */
const name = z.string().regex(PROVIDER_SLUG);
/** What the login page shows. Plain text; it reaches the browser. */
const label = z.string().min(1).max(80);

/** The bridge handoff (docs/09): the panel sends the browser to the provider's own `ssoUrl`. An entry without `kind` is one, as it always was. */
const bridgeSchema = z.strictObject({
  name,
  label,
  kind: z.literal('BRIDGE').optional(),
  /** Where the panel sends the browser to log in at the provider (the `/tasuke/sso` of the bridge contract). Never reaches the browser as a field of its own. */
  ssoUrl: z.string().max(2048).refine(isAllowedSsoUrl),
});

/** A code-flow entry (`CODE_FLOW_KINDS`): only the API knows where its provider lives, so the entry has no URL. */
const codeFlowSchema = z.strictObject({ name, label, kind: z.enum(CODE_FLOW_KINDS) });

const providersSchema = z
  .array(z.union([bridgeSchema, codeFlowSchema]))
  .max(10)
  .refine((list) => new Set(list.map((p) => p.name)).size === list.length);

export type BridgeProvider = z.infer<typeof bridgeSchema>;
export type CodeFlowProvider = z.infer<typeof codeFlowSchema>;
export type AgentProvider = BridgeProvider | CodeFlowProvider;

/** Whether the panel starts this sign-in through the API's code flow rather than the bridge handoff. */
export const isCodeFlow = (provider: AgentProvider): provider is CodeFlowProvider => provider.kind !== undefined && provider.kind !== 'BRIDGE';

/**
 * `NUXT_AGENT_PROVIDERS`: JSON `[{ name, label, ssoUrl }]` for a bridge and `[{ name, label, kind }]` for a provider of the code flow (`OIDC`, `GOOGLE_WORKSPACE`, `GOOGLE`), whose
 * address, client and secret live in the API only (an entry of `AGENT_IDENTITY_PROVIDERS` or one the organization configured). Blank means none. Nitro parses a JSON value of a `NUXT_` variable into data before the BFF reads it,
 * so a list that is already parsed is accepted next to the text. A bad value fails with the variable's name only: the URLs are configuration.
 */
export function parseAgentProviders(raw: unknown): readonly AgentProvider[] {
  let json: unknown = raw;
  if (raw === undefined || raw === null) return [];
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return [];
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Invalid configuration: ${VARIABLE}`);
    }
  }
  const parsed = providersSchema.safeParse(json);
  if (!parsed.success) throw new Error(`Invalid configuration: ${VARIABLE}`);
  return parsed.data;
}
