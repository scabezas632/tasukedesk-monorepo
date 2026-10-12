import { diagnoseInstallation } from '../../doctor/doctor.command.js';
import type { DoctorFinding } from '../../doctor/doctor-finding.js';
import { describeFinding } from '../../doctor/finding-view.js';
import type { DiagnosisFinding, InstallationDiagnosis } from '../application/ports/installation-diagnosis.js';

/**
 * `InstallationDiagnosis` over the checks of `doctor` (SP-13a), run in the API's process on its own environment with the same adapters as the `doctor` role: the panel's
 * «Instalación» page and the command never disagree. Each finding is said as the report says it (title, sentence, cause, fix, the facts no sentence reads).
 */
export class DoctorInstallationDiagnosis implements InstallationDiagnosis {
  constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly diagnose: (env: NodeJS.ProcessEnv) => Promise<DoctorFinding[]> = diagnoseInstallation,
  ) {}

  async run(): Promise<readonly DiagnosisFinding[]> {
    return (await this.diagnose(this.env)).map(describeFinding);
  }
}
