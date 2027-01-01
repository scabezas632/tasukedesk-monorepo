import { expect, it } from 'vitest';
import { SystemClock } from '../../shared/infrastructure/system-clock.js';
import { antivirusProbeOf } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import { checkAntivirus } from '../checks/antivirus.check.js';

/** The check of `doctor` against a real ClamAV, where there is one: see `clamav-malware.scanner.clamd.spec.ts` for `CLAMAV_TEST_ADDRESS`. */
const address = process.env.CLAMAV_TEST_ADDRESS ?? '';

it.skipIf(address === '')('finds nothing wrong in a real clamd but, at most, the age of its signatures (ADR-0193 §7)', async () => {
  const [host = '', port = ''] = address.split(':');
  const probe = antivirusProbeOf({ scanner: 'clamav', host, port: Number(port), timeoutMs: 30_000 }).unwrap();
  const findings = await checkAntivirus(probe, { antivirus: 'ClamAV', clock: new SystemClock() });
  expect(['ANTIVIRUS_READY', 'ANTIVIRUS_SIGNATURES_OLD']).toContain(findings[0]?.code);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.facts?.['signatureDays']).toBeTypeOf('number');
}, 40_000);
