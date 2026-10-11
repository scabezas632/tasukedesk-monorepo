import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { isSecureOrLoopbackUrl } from '../../domain/oidc-settings.js';

/** F65: the variable that says where the API is reached from outside (the origin and, behind a proxy, its path prefix). */
export const API_PUBLIC_URL_VARIABLE = 'API_PUBLIC_URL';

export interface ApiPublicUrlConfig {
  /** Without a trailing slash. Absent: the API does not say its own public URLs (the client key set URL is left out). */
  readonly publicUrl?: string;
}

/**
 * Optional. https, or plain http on this machine (local development), with no credentials, query or fragment. A bad value fails the boot naming the variable only.
 */
export function parseApiPublicUrlEnv(env: NodeJS.ProcessEnv): ApiPublicUrlConfig {
  const raw = env[API_PUBLIC_URL_VARIABLE]?.trim();
  if (raw === undefined || raw === '') return {};
  if (!isSecureOrLoopbackUrl(raw)) throw new InvalidEnvironmentError([API_PUBLIC_URL_VARIABLE]);
  const url = new URL(raw);
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) throw new InvalidEnvironmentError([API_PUBLIC_URL_VARIABLE]);
  return { publicUrl: url.href.replace(/\/+$/, '') };
}

/** Typed `apiPublicUrl` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const apiPublicUrlConfig = registerAs('apiPublicUrl', (): ApiPublicUrlConfig => parseApiPublicUrlEnv(process.env));
