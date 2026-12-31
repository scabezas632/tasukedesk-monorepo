import type { StoreCopyStep } from '../../../shared/infrastructure/attachment-store/store-copy-step.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { attachmentStoreAt } from '../../../ticketing/infrastructure/attachments/attachment-store.factory.js';
import { ErasureRegisterSchema } from '../persistence/erasure-register.schema.js';
import type { ErasureRegisterDoc } from '../persistence/erasure-register.schema.js';
import { MongoErasureRegister } from '../persistence/mongo-erasure-register.js';

/** The register of erasures in `attachments copy-store [--verify]` (ADR-0191 §8, ADR-0072 §4): it is not the file of any ticket, so nobody else would take it to the new store. */
export const copyErasureRegister: StoreCopyStep = async (run) => {
  const rows = new TenantScopedCollection(run.tenantModels.model<ErasureRegisterDoc>('ErasureRegister', ErasureRegisterSchema), run.tenants);
  const previous = new MongoErasureRegister(rows, attachmentStoreAt(run.previous, run.tenantModels));
  const current = new MongoErasureRegister(rows, attachmentStoreAt(run.current, run.tenantModels));
  let missing = 0;
  for (const tenantId of run.organizations) {
    const lacking = await run.tenants.run(tenantId, async () => {
      if (!run.verify) await current.copyFrom(previous);
      return current.missingFrom(previous);
    });
    if (lacking > 0) run.line(`erasure_register_missing tenant=${tenantId} erasures=${lacking}`);
    missing += lacking;
  }
  run.line(`erasure_register_${run.verify ? 'verify' : 'copy'}_finished organizations=${run.organizations.length} missing=${missing}`);
  return missing === 0;
};
