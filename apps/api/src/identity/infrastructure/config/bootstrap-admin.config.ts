import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import type { BootstrapPlatformAdminCommand } from '../../application/bootstrap-platform-admin.js';

/** Deployment variables of the first PLATFORM_ADMIN (ADR-0017). */
const VARIABLE = {
  provider: 'BOOTSTRAP_ADMIN_PROVIDER',
  subject: 'BOOTSTRAP_ADMIN_SUBJECT',
  displayName: 'BOOTSTRAP_ADMIN_NAME',
  email: 'BOOTSTRAP_ADMIN_EMAIL',
} as const;
const REQUIRED = ['provider', 'subject', 'displayName'] as const;

const schema = z.object({
  provider: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
  subject: z.string().max(255),
  displayName: z.string().max(255),
  email: z.email().max(255).optional(),
});

const read = (env: NodeJS.ProcessEnv, field: keyof typeof VARIABLE): string | undefined => {
  const value = env[VARIABLE[field]]?.trim();
  return value === undefined || value === '' ? undefined : value;
};

/**
 * All or nothing: nothing set disables the bootstrap; provider, subject and name set (e-mail optional) enable it;
 * anything in between fails the boot. Errors name variables only: the subject and the e-mail are personal data.
 */
export function parseBootstrapAdminEnv(env: NodeJS.ProcessEnv): BootstrapPlatformAdminCommand | undefined {
  const values = { provider: read(env, 'provider'), subject: read(env, 'subject'), displayName: read(env, 'displayName'), email: read(env, 'email') };
  if (Object.values(values).every((value) => value === undefined)) return undefined;
  const missing = REQUIRED.filter((field) => values[field] === undefined).map((field) => VARIABLE[field]);
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new InvalidEnvironmentError(fields.map((field) => VARIABLE[field as keyof typeof VARIABLE] ?? String(field)));
  }
  return parsed.data;
}

/** Typed `bootstrapAdmin` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const bootstrapAdminConfig = registerAs('bootstrapAdmin', () => ({ admin: parseBootstrapAdminEnv(process.env) }));
