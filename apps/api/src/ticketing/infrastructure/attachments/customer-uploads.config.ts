import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';

/** ADR-0111 §3: the abuse brakes of the customers' uploads from the widget, per contact in their organization. */
export interface CustomerUploadsConfig {
  /** `CUSTOMER_UPLOAD_RATE_LIMIT` uploads every `CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS`, counted in Mongo for every replica (429 past it). */
  readonly rateLimit: { readonly limit: number; readonly windowSeconds: number };
  /** `CUSTOMER_MAX_PENDING_UPLOADS`: the uploads one contact may have pending at once (422 `TOO_MANY_ATTACHMENTS` past it). */
  readonly maxPendingPerContact: number;
}

/** ADR-0111 «Preguntas resueltas» 1: 30 uploads every 10 minutes and 20 pending (two whole messages) per contact. */
export const DEFAULT_CUSTOMER_UPLOADS_CONFIG: CustomerUploadsConfig = { rateLimit: { limit: 30, windowSeconds: 600 }, maxPendingPerContact: 20 };

const VARIABLE = {
  limit: 'CUSTOMER_UPLOAD_RATE_LIMIT',
  window: 'CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS',
  pending: 'CUSTOMER_MAX_PENDING_UPLOADS',
} as const;

const count = z.coerce.number().int().min(1).max(1_000_000);
const seconds = z.coerce.number().int().min(1).max(86_400);

/** Optional variables with defaults; a malformed one fails the boot and the error names the variable only. */
export function parseCustomerUploadsEnv(env: NodeJS.ProcessEnv): CustomerUploadsConfig {
  const invalid: string[] = [];
  const number = (name: string, schema: z.ZodType<number>, fallback: number): number => {
    const raw = env[name]?.trim();
    if (raw === undefined || raw === '') return fallback;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    invalid.push(name);
    return fallback;
  };
  const defaults = DEFAULT_CUSTOMER_UPLOADS_CONFIG;
  const config: CustomerUploadsConfig = {
    rateLimit: { limit: number(VARIABLE.limit, count, defaults.rateLimit.limit), windowSeconds: number(VARIABLE.window, seconds, defaults.rateLimit.windowSeconds) },
    maxPendingPerContact: number(VARIABLE.pending, count, defaults.maxPendingPerContact),
  };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return config;
}

/** Typed `customerUploads` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const customerUploadsConfig = registerAs('customerUploads', (): CustomerUploadsConfig => parseCustomerUploadsEnv(process.env));
