import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';

/** An address of another site, as a browser writes it: `https`, without a user or a password. Left blank, there is none. `tidy` takes off what is not to be kept. */
export function parseSecureUrl(raw: string | null, max: number, tidy?: (url: URL) => void): Result<string | null, 'INVALID' | 'TOO_LONG'> {
  const written = raw?.trim() ?? '';
  if (written === '') return Ok(null);
  const url = URL.parse(written);
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '') return Err('INVALID');
  tidy?.(url);
  return url.href.length > max ? Err('TOO_LONG') : Ok(url.href);
}
