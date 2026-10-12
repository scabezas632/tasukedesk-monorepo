import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { MongoServerInfo } from '../doctor-ports.js';

/** Tokens, sessions and scheduled replies are judged by the API's clock and stored by MongoDB's: past these, the two disagree in ways people notice. */
export const CLOCK_SKEW_WARN_MS = 2_000;
export const CLOCK_SKEW_FAIL_MS = 30_000;

/** The local clock against MongoDB's, the round trip already halved by the adapter (`localTime` is the middle of it). */
export function checkClock(info: Pick<MongoServerInfo, 'serverTime' | 'localTime'>): DoctorFinding[] {
  const skewMs = Math.abs(Math.round(info.localTime.getTime() - info.serverTime.getTime()));
  if (skewMs > CLOCK_SKEW_FAIL_MS) return [finding('clock', DoctorStatus.FAIL, 'CLOCK_SKEW_SEVERE', { skewMs })];
  if (skewMs > CLOCK_SKEW_WARN_MS) return [finding('clock', DoctorStatus.WARN, 'CLOCK_SKEW', { skewMs })];
  return [finding('clock', DoctorStatus.OK, 'CLOCK_IN_SYNC', { skewMs })];
}
