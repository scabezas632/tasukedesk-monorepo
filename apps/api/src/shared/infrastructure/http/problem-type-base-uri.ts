import { z } from 'zod';
import { publicUrlDerived } from '../../../config/public-url.config.js';

/** Injection token for the namespace of Problem Details `type` URIs (errors-and-results). */
export const PROBLEM_TYPE_BASE_URI = Symbol('PROBLEM_TYPE_BASE_URI');

const envSchema = z.object({
  // Stable identifier namespace; the URIs need not be dereferenceable. A default keeps local runs and
  // the OpenAPI entry point infra-free until the typed config module exists.
  PROBLEM_TYPE_BASE_URI: z.url().default('http://localhost:3000/problems'),
});

/**
 * Parses at provider creation, so an invalid value fails the boot. Trailing slashes are dropped. ADR-0052 §2: unset, it is `<PUBLIC_URL>/problems` when the installation
 * has one public address.
 */
export function readProblemTypeBaseUri(env: NodeJS.ProcessEnv = process.env): string {
  const derived = publicUrlDerived(env, 'PROBLEM_TYPE_BASE_URI', (origin) => `${origin}/problems`);
  return envSchema.parse({ PROBLEM_TYPE_BASE_URI: derived }).PROBLEM_TYPE_BASE_URI.replace(/\/+$/, '');
}
