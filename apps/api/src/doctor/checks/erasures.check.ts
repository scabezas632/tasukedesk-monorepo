import type { ErasureRegisterStatus } from '../../privacy/infrastructure/persistence/mongo-erasure-register.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

/**
 * The people who were erased (ADR-0191 §8): whether a restored backup brought some of them back, and whether the copy of the register is where a backup of the database does not
 * reach. Counts only.
 */
export function checkErasures({ erasures, toReapply, notCopied }: ErasureRegisterStatus, options: { readonly inDatabase: boolean }): DoctorFinding[] {
  if (erasures === 0) return [finding('erasures', DoctorStatus.SKIP, 'ERASURES_NONE')];
  const problems = [
    ...(toReapply > 0 ? [finding('erasures', DoctorStatus.FAIL, 'ERASURES_TO_REAPPLY', { erasures: toReapply })] : []),
    ...(notCopied > 0 ? [finding('erasures', DoctorStatus.WARN, 'ERASURES_NOT_COPIED', { erasures: notCopied })] : []),
    ...(options.inDatabase ? [finding('erasures', DoctorStatus.WARN, 'ERASURE_REGISTER_IN_DATABASE', { erasures })] : []),
  ];
  return problems.length > 0 ? problems : [finding('erasures', DoctorStatus.OK, 'ERASURE_REGISTER_READY', { erasures })];
}
