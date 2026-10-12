import type { ProviderDiscovery } from '../identity/application/ports/provider-discovery.js';
import type { Migration } from '../shared/infrastructure/migrations/migration.js';
import type { Clock } from '../shared/kernel/clock.js';
import { PROBE_TIMEOUT_MS } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import type { AttachmentStoreProbe } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { checkAttachmentStore } from './checks/attachment-store.check.js';
import { checkClock } from './checks/clock.check.js';
import { checkConfiguration } from './checks/configuration.check.js';
import { checkDatabases } from './checks/databases.check.js';
import { checkGeneratedSecrets } from './checks/generated-secrets.check.js';
import { checkMailboxes } from './checks/mailboxes.check.js';
import { checkMigrations } from './checks/migrations.check.js';
import { checkMongo, errorLabel } from './checks/mongo.check.js';
import { checkPublicUrl } from './checks/public-url.check.js';
import { checkSignInProviders } from './checks/sign-in-providers.check.js';
import { DoctorStatus, finding } from './doctor-finding.js';
import type { DoctorCheck, DoctorFinding } from './doctor-finding.js';
import type { DoctorDatabase, MailboxCounts, MongoServerInfo, PublicUrlProbe } from './doctor-ports.js';

/** What the checks reach the outside through: real adapters in `doctor.command.ts`, fakes in the tests. */
export interface DoctorAdapters {
  /** Called once, only with a valid `MONGODB_URI`. */
  database(uri: string, serverSelectionTimeoutMs: number): DoctorDatabase;
  attachmentStore(config: AttachmentsConfig): AttachmentStoreProbe;
  readonly discovery: ProviderDiscovery;
  readonly publicUrl: PublicUrlProbe;
  readonly clock: Clock;
  /** This build's data migrations (`MIGRATIONS`). */
  readonly migrations: readonly Migration[];
  readonly attachmentProbeTimeoutMs?: number;
}

/** A check that threw (a fault, not an outcome) is reported as such, by the error's class and code only, and the next check still runs. */
async function guarded(check: DoctorCheck, run: () => Promise<DoctorFinding[]> | DoctorFinding[]): Promise<DoctorFinding[]> {
  try {
    return await run();
  } catch (error) {
    return [finding(check, DoctorStatus.FAIL, 'CHECK_CRASHED', { error: errorLabel(error) })];
  }
}

const skipped = (check: DoctorCheck, code: 'SKIPPED_NO_DATABASE' | 'SKIPPED_INVALID_CONFIGURATION'): DoctorFinding[] => [finding(check, DoctorStatus.SKIP, code)];

const storeLabel = (config: AttachmentsConfig): string => (config.s3 === undefined ? config.store : `${config.store} (${config.s3.bucket}, ${config.s3.region})`);

/**
 * Every check of `doctor`, in order, read-only but for the probes the checks write and delete. A check that needs what an earlier one found broken (the
 * configuration, the database) is skipped, never run on a guess.
 */
export async function runDoctor(env: NodeJS.ProcessEnv, adapters: DoctorAdapters): Promise<DoctorFinding[]> {
  const configuration = checkConfiguration(env);
  const { config } = configuration;
  const findings: DoctorFinding[] = [...configuration.findings];
  findings.push(...(await guarded('secrets', () => checkGeneratedSecrets(env))));

  const database = config.mongoUri === undefined ? undefined : adapters.database(config.mongoUri, config.serverSelectionTimeoutMs ?? 5000);
  let info: MongoServerInfo | undefined;
  if (database === undefined) {
    findings.push(...skipped('mongodb', 'SKIPPED_INVALID_CONFIGURATION'));
  } else {
    const mongo = await guarded('mongodb', async () => {
      const result = await checkMongo(database);
      info = result.info;
      return result.findings;
    });
    findings.push(...mongo);
  }
  const noDatabase = database === undefined ? 'SKIPPED_INVALID_CONFIGURATION' : 'SKIPPED_NO_DATABASE';
  const reachable = database !== undefined && info !== undefined ? database : undefined;
  const migrations = config.migrations;

  findings.push(...(reachable === undefined ? skipped('databases', noDatabase) : await guarded('databases', () => checkDatabases(reachable))));
  if (reachable === undefined) findings.push(...skipped('migrations', noDatabase));
  else if (migrations === undefined) findings.push(...skipped('migrations', 'SKIPPED_INVALID_CONFIGURATION'));
  else findings.push(...(await guarded('migrations', async () => checkMigrations(await reachable.recordedMigrations(), { migrations: adapters.migrations, allowDowngrade: migrations.allowDowngrade }))));
  findings.push(...(info === undefined ? skipped('clock', noDatabase) : checkClock(info)));

  const attachments = config.attachments;
  if (attachments === undefined) findings.push(...skipped('attachments', 'SKIPPED_INVALID_CONFIGURATION'));
  else if (attachments.store === 'gridfs' && reachable === undefined) findings.push(...skipped('attachments', noDatabase));
  else {
    const timeoutMs = adapters.attachmentProbeTimeoutMs ?? PROBE_TIMEOUT_MS;
    findings.push(...(await guarded('attachments', () => checkAttachmentStore(adapters.attachmentStore(attachments), { store: storeLabel(attachments), clock: adapters.clock, timeoutMs }))));
  }

  const providers = config.providers;
  findings.push(...(providers === undefined ? skipped('sign-in', 'SKIPPED_INVALID_CONFIGURATION') : await guarded('sign-in', () => checkSignInProviders(providers, adapters.discovery))));
  findings.push(
    ...(await guarded('mailboxes', async () => {
      const counts: MailboxCounts | undefined = reachable === undefined ? undefined : await reachable.mailboxCounts();
      return checkMailboxes(config.gmail, { sealing: config.sealing ?? false, counts, unavailable: noDatabase });
    })),
  );
  findings.push(...(await guarded('public-url', () => checkPublicUrl(config.publicUrl, adapters.publicUrl, adapters.clock))));
  return findings;
}
