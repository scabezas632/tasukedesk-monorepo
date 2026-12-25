import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';

/** Everything that Unicode says starts another line. */
const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;

/** One line of text as the academy stores it, trimmed and in one Unicode form (NFC), or why it is not one. */
export function parseLine(raw: string, max: number): Result<string, 'INVALID' | 'TOO_LONG'> {
  const line = raw.trim().normalize('NFC');
  if (LINE_BREAK.test(line)) return Err('INVALID');
  return characterCount(line) > max ? Err('TOO_LONG') : Ok(line);
}
