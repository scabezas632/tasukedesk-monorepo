import { S3Client } from '@aws-sdk/client-s3';
import { GuardedProviderDiscovery } from '../identity/infrastructure/oidc/guarded-provider-discovery.js';
import { createInstallationFetch } from '../identity/infrastructure/oidc/oidc-fetches.js';
import { createGuardedFetch } from '../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { MIGRATIONS } from '../shared/infrastructure/migrations/registry.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { SystemClock } from '../shared/infrastructure/system-clock.js';
import type { AttachmentStoreProbe } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { GridFsAttachmentStore } from '../ticketing/infrastructure/attachments/gridfs-attachment.store.js';
import { S3AttachmentStore } from '../ticketing/infrastructure/attachments/s3-attachment.store.js';
import { exitCodeOf, formatReport } from './doctor-report.js';
import { MongoDoctorDatabase } from './mongo-doctor-database.js';
import { NodePublicUrlProbe } from './node-public-url.probe.js';
import { runDoctor } from './run-doctor.js';
import type { DoctorAdapters } from './run-doctor.js';
import { parseGmailEnv } from '../email/infrastructure/gmail.config.js';

/** Where Google returns after a consent, from the environment; `undefined` when it is invalid (the configuration check says so) or there is none. */
function gmailRedirectUriOf(env: NodeJS.ProcessEnv): string | undefined {
  try {
    return parseGmailEnv(env).redirectUri;
  } catch {
    return undefined;
  }
}
import type { DoctorFinding } from './doctor-finding.js';

/** EX_USAGE: the entrypoint's own code for a role or an argument it does not know. */
const USAGE_ERROR = 64;
const ALLOW_WARNINGS = '--allow-warnings';

/**
 * The attachment store as the ticketing module builds it (`attachmentStoreOf`), for its probe only. GridFS probes in the shared database, the one location it
 * asks the registry of the tenants' models for, so the doctor's own connection stands in for that registry.
 */
function attachmentStoreOf(config: AttachmentsConfig, database: () => MongoDoctorDatabase | undefined): AttachmentStoreProbe {
  const s3 = config.s3;
  if (config.store === 's3' && s3 !== undefined) {
    const client = new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }) });
    return new S3AttachmentStore(client, { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
  }
  const shared: Pick<TenantModels, 'connectionAt'> = {
    connectionAt: () => {
      const opened = database();
      return opened === undefined ? Promise.reject(new Error('MongoDB is not configured')) : opened.sharedConnection();
    },
  };
  return new GridFsAttachmentStore(shared as TenantModels);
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
      attachmentStore: (config) => attachmentStoreOf(config, () => database),
      discovery: new GuardedProviderDiscovery({ STRICT: createGuardedFetch(), INSTALLATION: createInstallationFetch() }),
      publicUrl: new NodePublicUrlProbe(),
      clock,
      migrations: MIGRATIONS,
      // ADR-0052 §5: the API knows the client it saved; the doctor role reads its id from the directory, with the redirect URI of the configuration.
      storedGmailClient: options.storedGmailClient ?? (async () => {
        const clientId = await database?.storedGmailClientId();
        const redirectUri = gmailRedirectUriOf(env);
        return clientId === undefined || redirectUri === undefined ? undefined : { clientId, redirectUri };
      }),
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
