import { z } from 'zod';

const VARIABLE = 'NUXT_AGENT_PROVIDERS';

/** HTTPS, or plain http for a provider on this machine (local development and CI). */
const isAllowedSsoUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (username !== '' || password !== '') return false;
  return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'));
};

const providerSchema = z.strictObject({
  /** Matches the `name` of the provider in the API's `AGENT_IDENTITY_PROVIDERS`. */
  name: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
  /** What the login page shows. Plain text; it reaches the browser. */
  label: z.string().min(1).max(80),
  /** Where the panel sends the browser to log in at the provider (the `/tasuke/sso` of the bridge contract). Never reaches the browser as a field of its own. */
  ssoUrl: z.string().max(2048).refine(isAllowedSsoUrl),
});
const providersSchema = z.array(providerSchema).max(10).refine((list) => new Set(list.map((p) => p.name)).size === list.length);

export type AgentProvider = z.infer<typeof providerSchema>;

/**
 * `NUXT_AGENT_PROVIDERS`: JSON `[{ name, label, ssoUrl }]`. Blank means none. Nitro parses a JSON value of a `NUXT_` variable into data before the BFF reads it,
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
