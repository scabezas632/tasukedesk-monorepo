import { classifyError } from '../../shared/infrastructure/safe-error-code.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { DoctorDatabase, MongoServerInfo } from '../doctor-ports.js';

/** Above this round trip, every request (several queries each) feels slow: a database in another region. */
export const SLOW_ROUND_TRIP_MS = 250;

/** MongoDB's `AuthenticationFailed`. */
const AUTHENTICATION_FAILED = 18;

/** `Name code`: what may be shown of a driver error (its message can echo the connection string). */
export function errorLabel(error: unknown): string {
  const { name, code } = classifyError(error);
  return code === undefined ? name : `${name} ${String(code)}`;
}

/** MongoDB answers, is a replica set and runs a transaction. `info` is what the clock check needs, when the server answered. */
export async function checkMongo(database: DoctorDatabase): Promise<{ readonly findings: DoctorFinding[]; readonly info?: MongoServerInfo }> {
  let info: MongoServerInfo;
  try {
    info = await database.serverInfo();
  } catch (error) {
    const auth = classifyError(error).code === AUTHENTICATION_FAILED;
    return { findings: [auth ? finding('mongodb', DoctorStatus.FAIL, 'MONGO_AUTH_FAILED') : finding('mongodb', DoctorStatus.FAIL, 'MONGO_UNREACHABLE', { error: errorLabel(error) })] };
  }
  if (info.replicaSetName === undefined || info.replicaSetName === '') return { findings: [finding('mongodb', DoctorStatus.FAIL, 'MONGO_NOT_REPLICA_SET', { version: info.version })], info };
  try {
    await database.tryTransaction();
  } catch (error) {
    return { findings: [finding('mongodb', DoctorStatus.FAIL, 'MONGO_TRANSACTIONS_FAILED', { error: errorLabel(error) })], info };
  }
  const latencyMs = Math.round(info.roundTripMs);
  const findings = [finding('mongodb', DoctorStatus.OK, 'MONGO_READY', { version: info.version, replicaSet: info.replicaSetName, latencyMs, atlas: info.atlas })];
  if (latencyMs > SLOW_ROUND_TRIP_MS) findings.push(finding('mongodb', DoctorStatus.WARN, 'MONGO_SLOW', { latencyMs }));
  return { findings, info };
}
