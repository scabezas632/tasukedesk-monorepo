import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';

/** One line of text as the academy stores it, trimmed and in one Unicode form (NFC), or why it is not one. */
export function parseLine(raw: string, max: number): Result<string, 'INVALID' | 'TOO_LONG'> {
  const line = raw.trim().normalize('NFC');
  if (/[\r\n]/.test(line)) return Err('INVALID');
  return characterCount(line) > max ? Err('TOO_LONG') : Ok(line);
}
