import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeClamd } from '../../../test/fakes/fake-clamd.js';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { MalwareScannerUnavailable } from '../../ticketing/application/ports/malware.scanner.js';
import { ScanStatus } from '../../ticketing/domain/attachment.js';
import { antivirusLabel, antivirusProbeOf, EICAR, LOCKED_ZIP } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { AntivirusProbe } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import { checkAntivirus } from '../checks/antivirus.check.js';

const ANTIVIRUS = 'ClamAV (clamav:3310)';
const clock = new FakeClock(new Date('2027-01-08T12:00:00.000Z'));

describe('the check of the antivirus (ADR-0193 §7)', () => {
  const check = (probe: Partial<AntivirusProbe> = {}) =>
    checkAntivirus(
      {
        scan: (content) => Promise.resolve(content === EICAR ? ScanStatus.INFECTED : ScanStatus.UNSCANNABLE),
        signaturesDate: () => Promise.resolve(new Date('2027-01-07T06:00:00.000Z')),
        ...probe,
      },
      { antivirus: ANTIVIRUS, clock },
    );

  it('passes when it detects the test file, tells a locked one and its signatures are recent', async () => {
    expect(await check()).toEqual([{ check: 'antivirus', status: 'ok', code: 'ANTIVIRUS_READY', facts: { antivirus: ANTIVIRUS, signatureDays: 1 } }]);
  });

  it('fails, and says nothing else, when it does not answer', async () => {
    expect(await check({ scan: () => Promise.reject(new MalwareScannerUnavailable()) })).toEqual([
      { check: 'antivirus', status: 'fail', code: 'ANTIVIRUS_UNAVAILABLE', facts: { antivirus: ANTIVIRUS } },
    ]);
  });

  it('fails when it does not detect the standard test file', async () => {
    const findings = await check({ scan: (content) => Promise.resolve(content === EICAR ? ScanStatus.CLEAN : ScanStatus.UNSCANNABLE) });
    expect(findings).toEqual([{ check: 'antivirus', status: 'fail', code: 'ANTIVIRUS_DETECTS_NOTHING', facts: { antivirus: ANTIVIRUS } }]);
  });

  it('fails when it says a file with a password is clean', async () => {
    const findings = await check({ scan: (content) => Promise.resolve(content === EICAR ? ScanStatus.INFECTED : ScanStatus.CLEAN) });
    expect(findings).toEqual([{ check: 'antivirus', status: 'fail', code: 'ANTIVIRUS_HIDES_LOCKED_FILES', facts: { antivirus: ANTIVIRUS } }]);
  });

  it.each([
    ['exactly 7 days old', '2027-01-01T12:00:00.000Z', 'ANTIVIRUS_READY', { signatureDays: 7 }],
    ['more than 7 days old', '2027-01-01T11:59:00.000Z', 'ANTIVIRUS_SIGNATURES_OLD', { signatureDays: 7 }],
    ['8 days old', '2026-12-31T12:00:00.000Z', 'ANTIVIRUS_SIGNATURES_OLD', { signatureDays: 8 }],
  ])('reads signatures %s', async (_, date, code, facts) => {
    expect(await check({ signaturesDate: () => Promise.resolve(new Date(date)) })).toMatchObject([{ code, facts }]);
  });

  it('warns when it does not say how old its signatures are', async () => {
    expect(await check({ signaturesDate: () => Promise.resolve(undefined) })).toEqual([
      { check: 'antivirus', status: 'warn', code: 'ANTIVIRUS_SIGNATURES_UNKNOWN', facts: { antivirus: ANTIVIRUS } },
    ]);
  });

  it('sends the test file whole', () => {
    expect(EICAR).toHaveLength(68);
    expect(LOCKED_ZIP.toString('latin1', 0, 2)).toBe('PK');
  });
});

describe('the antivirus the check asks (ADR-0193 §7)', () => {
  let clamd: FakeClamd;
  let port: number;
  beforeEach(async () => {
    clamd = new FakeClamd();
    port = await clamd.listen();
  });
  afterEach(() => clamd.close());
  const probe = (): AntivirusProbe => antivirusProbeOf({ scanner: 'clamav', host: '127.0.0.1', port, timeoutMs: 20_000 }).unwrap();

  it('is none in an installation without one', () => {
    expect(antivirusProbeOf({ scanner: 'none' }).isNone()).toBe(true);
  });

  it('names where it listens', () => {
    expect(antivirusLabel({ scanner: 'clamav', host: 'clamav', port: 3310, timeoutMs: 30_000 })).toBe(ANTIVIRUS);
  });

  it('scans as the API does', async () => {
    clamd.instream = 'stream: Eicar-Test-Signature FOUND';
    expect(await probe().scan(EICAR)).toBe(ScanStatus.INFECTED);
    expect(clamd.received[0]?.equals(EICAR)).toBe(true);
  });

  it.each([
    ['ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026', '2026-12-13T06:26:32.000Z'],
    ['ClamAV 1.5.5/28228/Fri Jan  1 06:26:32 2027', '2027-01-01T06:26:32.000Z'],
  ])('reads the date of its signatures from %s', async (version, date) => {
    clamd.version = version;
    expect((await probe().signaturesDate())?.toISOString()).toBe(date);
  });

  it.each(['ClamAV 1.5.5', 'ClamAV 1.5.5/28210/yesterday', { does: 'hang up' } as const])('reads no date from %j', async (version) => {
    clamd.version = version;
    expect(await probe().signaturesDate()).toBeUndefined();
  });
});
