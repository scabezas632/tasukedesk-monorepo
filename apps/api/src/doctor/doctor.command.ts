import { GuardedProviderDiscovery } from '../identity/infrastructure/oidc/guarded-provider-discovery.js';
import { createInstallationFetch } from '../identity/infrastructure/oidc/oidc-fetches.js';
import { createGuardedFetch } from '../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { articleVideoStoreOf } from '../knowledge/infrastructure/article-videos/article-video-store.config.js';
import { captionGeneratorOf } from '../knowledge/infrastructure/caption-generator/caption-generator.config.js';
import { loadWidgetBundle } from '../installation/infrastructure/widget-bundle/file-widget-bundle.source.js';
import type { ErasureRegisterStatus } from '../privacy/infrastructure/persistence/mongo-erasure-register.js';
import { erasureStatusOf } from '../privacy/infrastructure/reapply/erasure-status.js';
import { MIGRATIONS } from '../shared/infrastructure/migrations/registry.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { InstallationDatabase } from '../shared/infrastructure/persistence/installation-database.js';
import { SystemClock } from '../shared/infrastructure/system-clock.js';
import { antivirusProbeOf } from '../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { AttachmentStoreProbe } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import { attachmentStoreOf } from '../ticketing/infrastructure/attachments/attachment-store.factory.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { exitCodeOf, formatReport } from './doctor-report.js';
import { MongoDoctorDatabase } from './mongo-doctor-database.js';
import { NodePublicUrlProbe } from './node-public-url.probe.js';
import { runDoctor } from './run-doctor.js';
import type { DoctorAdapters } from './run-doctor.js';
import type { DoctorFinding } from './doctor-finding.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
const ALLOW_WARNINGS = '--allow-warnings';

/**
 * The attachment store as the ticketing module builds it (`attachmentStoreOf`, both stores during a change of store), for its probe only. GridFS probes in the
 * shared database, the one location it asks the registry of the tenants' models for, so the doctor's own connection stands in for that registry.
 */
function doctorAttachmentStoreOf(config: AttachmentsConfig, database: () => MongoDoctorDatabase | undefined): AttachmentStoreProbe {
  const shared: Pick<TenantModels, 'connectionAt'> = {
    connectionAt: () => {
      const opened = database();
      return opened === undefined ? Promise.reject(new Error('MongoDB is not configured')) : opened.sharedConnection();
    },
  };
  return attachmentStoreOf(config, shared as TenantModels);
}

/** `runDoctor` asks it only once the database answered. */
async function erasuresIn(config: AttachmentsConfig, database: MongoDoctorDatabase | undefined): Promise<ErasureRegisterStatus> {
  if (database === undefined) throw new Error('MongoDB is not configured');
  return erasureStatusOf(new InstallationDatabase(await database.sharedConnection(), await database.directoryConnection()), config);
}

/**
 * Every check of `doctor` on `env`, with the real adapters (the installation's MongoDB, its attachment store, the providers' discovery, DNS and TLS), and the database
 * connection it opened closed again. What `doctor` prints, and what the panel's «Instalación» page shows (ADR-0052 §5), run in the API's own process.
 */
export async function diagnoseInstallation(env: NodeJS.ProcessEnv, options: Pick<DoctorAdapters, 'storedGmailClient'> = {}): Promise<DoctorFinding[]> {
  const clock = new SystemClock();
  let database: MongoDoctorDatabase | undefined;
  try {
    return await runDoctor(env, {
      database: (uri, serverSelectionTimeoutMs) => (database = new MongoDoctorDatabase(uri, { serverSelectionTimeoutMs, clock })),
      attachmentStore: (config) => doctorAttachmentStoreOf(config, () => database),
      antivirus: antivirusProbeOf,
      erasures: (config) => erasuresIn(config, database),
      articleVideoStore: (config) => articleVideoStoreOf(config, clock),
      captionGenerator: captionGeneratorOf,
      discovery: new GuardedProviderDiscovery({ STRICT: createGuardedFetch(), INSTALLATION: createInstallationFetch() }),
      publicUrl: new NodePublicUrlProbe(),
      clock,
      migrations: MIGRATIONS,
      widgetBundle: (directory, file) => loadWidgetBundle(directory, file),
      ...options, // ADR-0052 §5: the API passes the Gmail client it saved; without it the doctor reads the id from the directory (`runDoctor`)
    });
  } finally {
    await database?.close();
  }
}

/**
 * `node dist/main.js doctor [--allow-warnings]` (the image's `doctor` role, docs/14): diagnoses the installation from the API's own environment, prints the report
 * and answers the exit code: 0 all good, 1 a check failed, 2 warnings only (0 with `--allow-warnings`, what `helm test` uses), 64 an unknown argument. It applies
 * nothing: its only writes are probe documents it deletes.
 */
export async function runDoctorCommand(args: readonly string[], env: NodeJS.ProcessEnv = process.env, out: { write(text: string): unknown } = process.stdout): Promise<number> {
  const unknown = args.filter((arg) => arg !== ALLOW_WARNINGS);
  if (unknown.length > 0) {
    out.write(`doctor: unknown argument ${JSON.stringify(unknown[0])} (usage: doctor [${ALLOW_WARNINGS}])\n`);
    return USAGE_ERROR;
  }
  const allowWarnings = args.includes(ALLOW_WARNINGS);
  const findings = await diagnoseInstallation(env);
  out.write(formatReport(findings, { allowWarnings }));
  return exitCodeOf(findings, { allowWarnings });
}
