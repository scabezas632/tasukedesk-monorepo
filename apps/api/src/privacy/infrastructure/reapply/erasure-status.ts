import type { InstallationDatabase } from '../../../shared/infrastructure/persistence/installation-database.js';
import type { AttachmentsConfig } from '../../../ticketing/infrastructure/attachments/attachments.config.js';
import { erasureRegisterOver } from '../persistence/erasure-register.factory.js';
import type { ErasureRegisterStatus } from '../persistence/mongo-erasure-register.js';

/** What the register of erasures says in every organization, added up: what `doctor` reports (ADR-0191 §8). */
export async function erasureStatusOf(installation: InstallationDatabase, config: AttachmentsConfig): Promise<ErasureRegisterStatus> {
  const register = erasureRegisterOver(config, installation.tenantModels(), installation.tenants);
  const total = { erasures: 0, toReapply: 0, notCopied: 0 };
  for (const tenantId of await installation.organizations()) {
    const { erasures, toReapply, notCopied } = await installation.tenants.run(tenantId, () => register.status());
    total.erasures += erasures;
    total.toReapply += toReapply;
    total.notCopied += notCopied;
  }
  return total;
}
