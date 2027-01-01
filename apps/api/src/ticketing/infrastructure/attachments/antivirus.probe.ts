import type { AppLogger } from '../../../shared/application/app-logger.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ScanStatus } from '../../domain/attachment.js';
import { ClamAvMalwareScanner } from './clamav-malware.scanner.js';
import { ClamdClient } from './clamd.client.js';
import type { MalwareScannerConfig } from './malware-scanner.config.js';

/** What `doctor` asks the antivirus of the installation (ADR-0193 §7). */
export interface AntivirusProbe {
  /** As the API scans: rejects with `MalwareScannerUnavailable` when there is no answer. */
  scan(content: Uint8Array): Promise<ScanStatus>;
  /** When its signatures were made; `undefined` when it does not say. Never rejects. */
  signaturesDate(): Promise<Date | undefined>;
}

/** The standard test file every antivirus detects, harmless; in two pieces so that no antivirus takes this source for it. */
export const EICAR = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''));

/** A text in a zip with a password (`zip -P`, Info-ZIP 3.0): what an antivirus cannot look into. */
export const LOCKED_ZIP = Buffer.from(
  'UEsDBAoACQAAABxsIV4byVdrGQAAAA0AAAAIAAAAcGxhbi50eHRlJagANlktNrE0QI9viSYd+Y87ONP/dKJJUEsHCBvJV2sZAAAADQAAAFBLAQIeAwoACQAAABxsIV4byVdrGQAAAA0AAAAIAAAAAAAAAAEAAAC0gQAAAABwbGFuLnR4dFBLBQYAAAAAAQABADYAAABPAAAAAAA=',
  'base64',
);

/** The probe waits less than the API does: its files are tiny, and the whole check has 30 seconds. */
const PROBE_TIMEOUT_MS = 10_000;
/** The test files are not attachments of anybody: what is found in them is the finding of the check, never a line in the log. */
const UNLOGGED: AppLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };
/** `ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026`: the engine, the number of its daily signatures and when they were made (UTC in its image). */
const VERSION = /^ClamAV [^/]+\/\d+\/\w{3} (\w{3}) +(\d{1,2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/;

function signaturesDateOf(version: string): Date | undefined {
  const [, month, day, time, year] = VERSION.exec(version) ?? [];
  const date = new Date(`${day} ${month} ${year} ${time} UTC`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** The name of the antivirus and where it listens, for the report. */
export const antivirusLabel = (config: Extract<MalwareScannerConfig, { scanner: 'clamav' }>): string => `ClamAV (${config.host}:${config.port})`;

/** `None` in an installation without an antivirus. */
export function antivirusProbeOf(config: MalwareScannerConfig): Option<AntivirusProbe> {
  if (config.scanner === 'none') return None;
  const address = { ...config, timeoutMs: Math.min(config.timeoutMs, PROBE_TIMEOUT_MS) };
  const scanner = new ClamAvMalwareScanner(address, UNLOGGED);
  const clamd = new ClamdClient(address);
  return Some({
    scan: (content) => scanner.scan(content, 'doctor'),
    signaturesDate: () => clamd.version().then(signaturesDateOf, () => undefined),
  });
}
