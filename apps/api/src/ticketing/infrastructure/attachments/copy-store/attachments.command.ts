import { InvalidEnvironmentError, parseEnv } from '../../../../config/env.js';
import type { StoreCopyStep } from '../../../../shared/infrastructure/attachment-store/store-copy-step.js';
import type { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { classifyError } from '../../../../shared/infrastructure/safe-error-code.js';
import { SystemClock } from '../../../../shared/infrastructure/system-clock.js';
import { AttachmentStoreCopy } from '../../../application/attachment-store-copy.js';
import type { StorePair } from '../../../application/attachment-store-copy.js';
import type { AttachmentStore } from '../../../application/ports/attachment.store.js';
import { attachmentStoreAt, attachmentStoreIdentity, currentStoreConfigOf } from '../attachment-store.factory.js';
import { parseAttachmentsEnv } from '../attachments.config.js';
import type { AttachmentsConfig } from '../attachments.config.js';
import { MongoAttachmentCopyDatabase } from './mongo-attachment-copy.database.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
/** The configuration is wrong, a store or the database failed, or something is missing or mismatched. */
const FAILED = 1;
const VERIFY = '--verify';
const USAGE = `usage: attachments copy-store [${VERIFY}]`;

export interface CopyStores {
  readonly previous: AttachmentStore;
  readonly current: AttachmentStore;
  readonly pair: StorePair;
}

/** The previous and the current store, each on its own (never the fallback over them), and their identities; `undefined` without a previous store. */
export function copyStoresOf(config: AttachmentsConfig, models: TenantModels): CopyStores | undefined {
  if (config.previous === undefined) return undefined;
  const current = currentStoreConfigOf(config);
  return {
    previous: attachmentStoreAt(config.previous, models),
    current: attachmentStoreAt(current, models),
    pair: { previous: attachmentStoreIdentity(config.previous), current: attachmentStoreIdentity(current) },
  };
}

/** A failure as its class and code only: a driver or SDK message can echo a connection string or a value. */
function classified(error: unknown): string {
  const { name, code } = classifyError(error);
  return `${name}${code === undefined ? '' : ` ${code}`}`;
}

/**
 * `node dist/main.js attachments copy-store [--verify]` (the image's `attachments` role, ADR-0072 §4 step 2): with the API's own environment, copies the
 * content of the ticket attachments, the quick replies' files and the product signatures' files from the previous store (`ATTACHMENT_STORE_PREVIOUS`) to the
 * current one, resuming where an earlier run stopped, or with `--verify` counts what the current store still lacks. Then it runs the `steps` of the contexts
 * this one does not know (the images of the articles, ADR-0170 §1), all of them whatever the others answered. Answers 0 when nothing is missing nor mismatched, 1 otherwise (or when the configuration, the database
 * or a store fails; the checkpoint keeps what was copied), 64 for a usage error. Prints ids, counts and bytes only (golden rule 7).
 */
export async function runAttachmentsCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  out: { write(text: string): unknown } = process.stdout,
  steps: readonly StoreCopyStep[] = [],
): Promise<number> {
  const [command, ...flags] = args;
  if (command !== 'copy-store' || flags.length > 1 || flags.some((flag) => flag !== VERIFY)) {
    out.write(`attachments: ${USAGE}\n`);
    return USAGE_ERROR;
  }
  const verify = flags.includes(VERIFY);
  let config: AttachmentsConfig;
  let mongo: ReturnType<typeof parseEnv>;
  try {
    config = parseAttachmentsEnv(env);
    if (config.previous === undefined) {
      out.write('attachments copy-store: no previous attachment store is configured: set ATTACHMENT_STORE_PREVIOUS (and ATTACHMENT_PREVIOUS_S3_* for S3) to the store the attachments are moving away from\n');
      return FAILED;
    }
    mongo = parseEnv(env);
  } catch (error) {
    if (!(error instanceof InvalidEnvironmentError)) throw error;
    out.write(`attachments copy-store: ${error.message}\n`);
    return FAILED;
  }

  const clock = new SystemClock();
  let database: MongoAttachmentCopyDatabase;
  try {
    database = await MongoAttachmentCopyDatabase.open(mongo.MONGODB_URI, { serverSelectionTimeoutMs: mongo.MONGODB_SERVER_SELECTION_TIMEOUT_MS, clock });
  } catch (error) {
    out.write(`attachments_copy_failed error=Cannot connect to MongoDB (${classified(error)})\n`);
    return FAILED;
  }
  try {
    const stores = copyStoresOf(config, database.tenantModels()) as CopyStores; // a previous store is configured: checked above
    const line = (text: string): void => void out.write(`${text}\n`);
    line(`attachments_${verify ? 'verify' : 'copy'}_started previous=${stores.pair.previous} current=${stores.pair.current}`);
    const copy = new AttachmentStoreCopy({ ...stores, source: database, checkpoints: database, log: { log: line, warn: line } });
    const report = verify ? await copy.verify() : await copy.copy();
    let complete = report.complete;
    if (steps.length > 0 && config.previous !== undefined) {
      const run = { organizations: await database.organizations(), tenantModels: database.tenantModels(), tenants: database.tenants, previous: config.previous, current: currentStoreConfigOf(config), verify, line };
      for (const step of steps) complete = (await step(run)) && complete;
    }
    return complete ? 0 : FAILED;
  } catch (error) {
    out.write(`attachments_copy_failed error=${classified(error)}\n`);
    return FAILED;
  } finally {
    await database.close();
  }
}
