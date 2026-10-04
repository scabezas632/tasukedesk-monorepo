import { z } from 'zod';

/**
 * Body of `POST /v1/auth/exchange` (ADR-0016): a token of a configured agent identity provider. The size cap is a
 * cheap guard before any parsing; real tokens are far smaller.
 */
export const exchangeTokenRequestSchema = z
  .object({ subjectToken: z.string().min(1).max(8192) })
  .meta({ id: 'ExchangeTokenRequest' });
export type ExchangeTokenRequest = z.infer<typeof exchangeTokenRequestSchema>;

/** Tasuke agent access token (RFC 6750 shape). No refresh token: callers exchange again. Roles are never in it. */
export const accessTokenSchema = z
  .object({
    accessToken: z.string(),
    tokenType: z.literal('Bearer'),
    /** Seconds until it expires. */
    expiresIn: z.number().int().positive(),
  })
  .meta({ id: 'AccessToken' });
export type AccessToken = z.infer<typeof accessTokenSchema>;
