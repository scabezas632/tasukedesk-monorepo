import { InvalidEnvironmentError, parseEnv } from '../../../config/env.js';
import { InstallationDatabase, openInstallationConnections } from '../../../shared/infrastructure/persistence/installation-database.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import { parseAttachmentsEnv } from '../../../ticketing/infrastructure/attachments/attachments.config.js';
import type { LeftInContext } from '../../application/erasure-reapplying.js';
import { erasureRegisterOver } from '../persistence/erasure-register.factory.js';
import { reapplyingOver } from './reapplying-over-mongo.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
/** The configuration is wrong, the database or the store failed, or somebody is not erased yet. */
const FAILED = 1;
const USAGE = 'usage: privacy reapply';

/** A failure as its class and code only: a message can echo a connection string or a value. */
function classified(error: unknown): string {
  const { name, code } = classifyError(error);
  return `${name}${code === undefined ? '' : ` ${code}`}`;
}

function textOf(left: LeftInContext): string {
  const what = 'failure' in left ? `failure=${left.failure}` : 'waiting' in left ? 'waiting=true' : `remaining=${left.remaining}`;
  return left.context === null ? what : `context=${left.context} ${what}`;
}

/**
 * `node dist/main.js privacy reapply` (the image's `privacy` role, ADR-0191 §8): with the API's own environment, erases again everybody who was erased, in every organization, after a
 * backup was restored and before the service is opened. It can run again. Answers 0 when nothing is left of anybody, 1 otherwise, 64 for a usage error. It prints ids and counts only.
 */
export async function runPrivacyCommand(args: readonly string[], env: NodeJS.ProcessEnv = process.env, out: { write(text: string): unknown } = process.stdout): Promise<number> {
  const line = (text: string): void => void out.write(`${text}\n`);
  if (args.length !== 1 || args[0] !== 'reapply') {
    line(`privacy: ${USAGE}`);
    return USAGE_ERROR;
  }
  let config: ReturnType<typeof parseAttachmentsEnv>;
  let mongo: ReturnType<typeof parseEnv>;
  try {
    [config, mongo] = [parseAttachmentsEnv(env), parseEnv(env)];
  } catch (error) {
    if (!(error instanceof InvalidEnvironmentError)) throw error;
    line(`privacy reapply: ${error.message}`);
    return FAILED;
  }
  let database: InstallationDatabase;
  try {
    const { shared, directory } = await openInstallationConnections(mongo.MONGODB_URI, mongo.MONGODB_SERVER_SELECTION_TIMEOUT_MS);
    database = new InstallationDatabase(shared, directory);
  } catch (error) {
    line(`privacy_reapply_failed error=Cannot connect to MongoDB (${classified(error)})`);
    return FAILED;
  }
  try {
    const register = erasureRegisterOver(config, database.tenantModels(), database.tenants);
    const reapplying = reapplyingOver(database, config, register);
    const organizations = await database.organizations();
    const total = { erasures: 0, incomplete: 0, failed: 0 };
    for (const tenantId of organizations) {
      try {
        await database.tenants.run(tenantId, async () => {
          const done = await reapplying.execute();
          for (const { requestId, left } of done) for (const one of left) line(`privacy_reapply_incomplete tenant=${tenantId} request=${requestId} ${textOf(one)}`);
          const incomplete = done.filter(({ left }) => left.length > 0).length;
          total.erasures += done.length;
          total.incomplete += incomplete;
          await register.copyOut();
          line(`privacy_reapply_organization tenant=${tenantId} erasures=${done.length} incomplete=${incomplete}`);
        });
      } catch (error) {
        total.failed += 1; // the others do not wait for this one
        line(`privacy_reapply_organization_failed tenant=${tenantId} error=${classified(error)}`);
      }
    }
    line(`privacy_reapply_finished organizations=${organizations.length} erasures=${total.erasures} incomplete=${total.incomplete} failed=${total.failed}`);
    return total.incomplete + total.failed === 0 ? 0 : FAILED;
  } catch (error) {
    line(`privacy_reapply_failed error=${classified(error)}`);
    return FAILED;
  } finally {
    await database.close();
  }
}
