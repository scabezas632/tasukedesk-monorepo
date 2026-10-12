import { diagnoseInstallation } from '../../doctor/doctor.command.js';
import { describeFinding } from '../../doctor/finding-view.js';
import type { DiagnosisFinding, InstallationDiagnosis } from '../application/ports/installation-diagnosis.js';

/**
 * `InstallationDiagnosis` over the checks of `doctor` (SP-13a), run in the API's process on its own environment with the same adapters as the `doctor` role: the panel's
 * «Instalación» page and the command never disagree. Each finding is said as the report says it (title, sentence, cause, fix, the facts no sentence reads).
 */
export class DoctorInstallationDiagnosis implements InstallationDiagnosis {
  constructor(
    private readonly env: NodeJS.ProcessEnv,
    /** ADR-0052 §5: the Gmail client this API saved from the panel (`InstallationGmailClient`), reported when `GMAIL_OAUTH_*` are not set. */
    private readonly savedGmailClient: () => { readonly clientId: string; readonly redirectUri: string; readonly source: string } | undefined = () => undefined,
    private readonly diagnose: typeof diagnoseInstallation = diagnoseInstallation,
  ) {}

  async run(): Promise<readonly DiagnosisFinding[]> {
    const storedGmailClient = (): Promise<{ readonly clientId: string; readonly redirectUri: string } | undefined> => {
      const client = this.savedGmailClient();
      return Promise.resolve(client?.source === 'INSTALLATION' ? { clientId: client.clientId, redirectUri: client.redirectUri } : undefined);
    };
    return (await this.diagnose(this.env, { storedGmailClient })).map(describeFinding);
  }
}
