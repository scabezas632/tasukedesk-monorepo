import type { Clock } from '../../shared/kernel/clock.js';
import { MalwareScannerUnavailable } from '../../ticketing/application/ports/malware.scanner.js';
import { ScanStatus } from '../../ticketing/domain/attachment.js';
import { EICAR, LOCKED_ZIP } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { AntivirusProbe } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

const DAY_MS = 24 * 60 * 60_000;
/** ADR-0193 §7: older signatures give a false sense of safety. New ones come out every day. */
const MAX_SIGNATURE_AGE_MS = 7 * DAY_MS;

/**
 * The antivirus does what the desk counts on (ADR-0193 §7): it answers, it detects the standard test file, it says so when it cannot look into a file (§4: with
 * its own defaults ClamAV calls it clean) and its signatures are recent.
 */
export async function checkAntivirus(probe: AntivirusProbe, { antivirus, clock }: { readonly antivirus: string; readonly clock: Clock }): Promise<DoctorFinding[]> {
  let detected: ScanStatus;
  let locked: ScanStatus;
  try {
    detected = await probe.scan(EICAR);
    locked = await probe.scan(LOCKED_ZIP);
  } catch (error) {
    if (!(error instanceof MalwareScannerUnavailable)) throw error;
    return [finding('antivirus', DoctorStatus.FAIL, 'ANTIVIRUS_UNAVAILABLE', { antivirus })];
  }
  const problems: DoctorFinding[] = [];
  if (detected !== ScanStatus.INFECTED) problems.push(finding('antivirus', DoctorStatus.FAIL, 'ANTIVIRUS_DETECTS_NOTHING', { antivirus }));
  if (locked === ScanStatus.CLEAN) problems.push(finding('antivirus', DoctorStatus.FAIL, 'ANTIVIRUS_HIDES_LOCKED_FILES', { antivirus }));

  const madeAt = await probe.signaturesDate();
  if (madeAt === undefined) return [...problems, finding('antivirus', DoctorStatus.WARN, 'ANTIVIRUS_SIGNATURES_UNKNOWN', { antivirus })];
  const age = Math.max(0, clock.now().getTime() - madeAt.getTime());
  const signatureDays = Math.floor(age / DAY_MS);
  if (age > MAX_SIGNATURE_AGE_MS) problems.push(finding('antivirus', DoctorStatus.WARN, 'ANTIVIRUS_SIGNATURES_OLD', { antivirus, signatureDays }));
  return problems.length > 0 ? problems : [finding('antivirus', DoctorStatus.OK, 'ANTIVIRUS_READY', { antivirus, signatureDays })];
}
