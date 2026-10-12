import { classifyError } from '../../shared/infrastructure/safe-error-code.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { DoctorDatabase } from '../doctor-ports.js';
import { errorLabel } from './mongo.check.js';

/** MongoDB's `Unauthorized`: the user lacks the role for the action. */
const UNAUTHORIZED = 13;

/** The configured user can write, read and delete in the directory, the shared database and each tenant's own database (ADR-0030 §2, §3). */
export async function checkDatabases(database: DoctorDatabase): Promise<DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  for (const name of await database.databases()) {
    try {
      await database.probeWrite(name);
      findings.push(finding('databases', DoctorStatus.OK, 'DATABASE_WRITABLE', { database: name }));
    } catch (error) {
      findings.push(
        classifyError(error).code === UNAUTHORIZED
          ? finding('databases', DoctorStatus.FAIL, 'DATABASE_ACCESS_DENIED', { database: name })
          : finding('databases', DoctorStatus.FAIL, 'DATABASE_PROBE_FAILED', { database: name, error: errorLabel(error) }),
      );
    }
  }
  return findings;
}
