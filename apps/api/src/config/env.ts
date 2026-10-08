import { z } from 'zod';

/** Environment shape of apps/api. It is an app concern: never exported to other packages (nestjs skill). */
const envSchema = z.object({
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\/\S+$/, 'must be a mongodb:// or mongodb+srv:// URI'),
  /** How long a driver operation waits for a reachable server before failing (readiness answers 503). */
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
});

export type Env = z.infer<typeof envSchema>;

/** Names the invalid variables only. Values are never echoed: a connection string can hold credentials. */
export class InvalidEnvironmentError extends Error {
  /** `where` says which part of a list variable is wrong ("entry 2"): a position, never the value. */
  constructor(
    readonly variables: readonly string[],
    where?: string,
  ) {
    super(`Invalid environment configuration: ${variables.join(', ')}${where === undefined ? '' : ` (${where})`}`);
    this.name = 'InvalidEnvironmentError';
  }
}

/** Parses at provider creation, so a missing or malformed variable fails the boot. */
export function parseEnv(env: NodeJS.ProcessEnv): Env {
  const parsed = envSchema.safeParse(env);
  if (parsed.success) return parsed.data;
  const variables = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? '(root)')))];
  throw new InvalidEnvironmentError(variables);
}
