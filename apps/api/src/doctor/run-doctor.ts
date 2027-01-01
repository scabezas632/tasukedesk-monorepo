import type { ProviderDiscovery } from '../identity/application/ports/provider-discovery.js';
import type { ArticleVideoStore } from '../knowledge/application/ports/article-videos.js';
import type { ArticleVideoStoreConfig } from '../knowledge/infrastructure/article-videos/article-video-store.config.js';
import type { CaptionGenerator } from '../knowledge/application/ports/caption-generator.js';
import { captionGeneratorLabel } from '../knowledge/infrastructure/caption-generator/caption-generator.config.js';
import type { CaptionGeneratorConfig } from '../knowledge/infrastructure/caption-generator/caption-generator.config.js';
import { WIDGET_BUNDLE_FILES } from '../installation/application/ports/widget-bundle.js';
import type { WidgetBundle, WidgetBundleFile } from '../installation/application/ports/widget-bundle.js';
import { parseWidgetBundleEnv } from '../installation/infrastructure/widget-bundle/widget-bundle.config.js';
import type { WidgetBundleConfig } from '../installation/infrastructure/widget-bundle/widget-bundle.config.js';
import type { Migration } from '../shared/infrastructure/migrations/migration.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { Option } from '../shared/kernel/result.js';
import { antivirusLabel } from '../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { AntivirusProbe } from '../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { MalwareScannerConfig } from '../ticketing/infrastructure/attachments/malware-scanner.config.js';
import { PROBE_TIMEOUT_MS } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import type { ErasureRegisterStatus } from '../privacy/infrastructure/persistence/mongo-erasure-register.js';
import type { AttachmentStoreProbe } from '../ticketing/infrastructure/attachments/attachment-store.probe.js';
import { attachmentStoreLabel } from '../ticketing/infrastructure/attachments/attachment-store.factory.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { checkAntivirus } from './checks/antivirus.check.js';
import { checkArticleVideos } from './checks/article-videos.check.js';
import { checkAttachmentStore } from './checks/attachment-store.check.js';
import { checkCaptionGenerator } from './checks/caption-generator.check.js';
import { checkClock } from './checks/clock.check.js';
import { checkConfiguration } from './checks/configuration.check.js';
import { checkDatabases } from './checks/databases.check.js';
import { checkErasures } from './checks/erasures.check.js';
import { checkGeneratedSecrets } from './checks/generated-secrets.check.js';
import { checkMailboxes } from './checks/mailboxes.check.js';
import { checkMigrations } from './checks/migrations.check.js';
import { checkMongo, errorLabel } from './checks/mongo.check.js';
import { checkPublicUrl } from './checks/public-url.check.js';
import { checkSignInProviders } from './checks/sign-in-providers.check.js';
import { checkWidgetBundle } from './checks/widget-bundle.check.js';
import { DoctorStatus, finding } from './doctor-finding.js';
import type { DoctorCheck, DoctorFinding } from './doctor-finding.js';
import type { DoctorDatabase, MailboxCounts, MongoServerInfo, PublicUrlProbe } from './doctor-ports.js';

/** What the checks reach the outside through: real adapters in `doctor.command.ts`, fakes in the tests. */
export interface DoctorAdapters {
  /** Called once, only with a valid `MONGODB_URI`. */
  database(uri: string, serverSelectionTimeoutMs: number): DoctorDatabase;
  attachmentStore(config: AttachmentsConfig): AttachmentStoreProbe;
  /** ADR-0191 §8: of every organization, asked only when the database answered. */
  /** The antivirus of the installation; `None` without one. */
  antivirus(config: MalwareScannerConfig): Option<AntivirusProbe>;
  erasures(config: AttachmentsConfig): Promise<ErasureRegisterStatus>;
  /** ADR-0170 §1: `None` in an installation that keeps no videos. */
  articleVideoStore(config: ArticleVideoStoreConfig): Option<ArticleVideoStore>;
  /** ADR-0179 §7: `None` where nobody writes the subtitles. */
  captionGenerator(config: CaptionGeneratorConfig): Option<CaptionGenerator>;
  readonly discovery: ProviderDiscovery;
  readonly publicUrl: PublicUrlProbe;
  readonly clock: Clock;
  /** ADR-0113 §3: one bundle of a directory, read as the API reads it at start (`loadWidgetBundle`). */
  widgetBundle(directory: string, file: WidgetBundleFile): Option<WidgetBundle>;
  /** This build's data migrations (`MIGRATIONS`). */
  readonly migrations: readonly Migration[];
  readonly attachmentProbeTimeoutMs?: number;
  /** ADR-0052 §5: the Gmail OAuth client saved from the panel (its id and where Google returns), asked only when `GMAIL_OAUTH_*` are not set. Never its secret. */
  readonly storedGmailClient?: () => Promise<{ readonly clientId: string; readonly redirectUri: string } | undefined>;
  /** The most one check may take (`CHECK_TIMEOUT_MS` by default): past it the check is reported as timed out and the next one runs. */
  readonly checkTimeoutMs?: number;
}

/** Longer than any bound inside a check (server selection, the store probe, a TLS handshake), short enough for `helm test`'s own deadline. */
export const CHECK_TIMEOUT_MS = 30_000;

class CheckTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super('The check did not finish in time');
    this.name = 'CheckTimeoutError';
  }
}

/**
 * A check that threw (a fault, not an outcome) is reported as such, by the error's class and code only; one that does not finish within `timeoutMs` is reported
 * as timed out (its work is abandoned, the timer never keeps the process alive). Either way the next check still runs.
 */
async function guardedCheck(check: DoctorCheck, run: () => Promise<DoctorFinding[]> | DoctorFinding[], timeoutMs = CHECK_TIMEOUT_MS): Promise<DoctorFinding[]> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CheckTimeoutError(timeoutMs)), timeoutMs);
    timer.unref();
  });
  try {
    const work = Promise.resolve().then(run);
    work.catch(() => undefined); // abandoned after a timeout: nobody waits for it
    return await Promise.race([work, deadline]);
  } catch (error) {
    if (error instanceof CheckTimeoutError) return [finding(check, DoctorStatus.FAIL, 'CHECK_TIMED_OUT', { timeoutMs: error.timeoutMs })];
    return [finding(check, DoctorStatus.FAIL, 'CHECK_CRASHED', { error: errorLabel(error) })];
  } finally {
    clearTimeout(timer);
  }
}

const skipped = (check: DoctorCheck, code: 'SKIPPED_NO_DATABASE' | 'SKIPPED_INVALID_CONFIGURATION'): DoctorFinding[] => [finding(check, DoctorStatus.SKIP, code)];


/**
 * ADR-0052 §5: the Gmail client saved from the panel, when `GMAIL_OAUTH_*` are not set. The API passes the one it holds; the `doctor` role reads its id from the directory,
 * but only from a database that answered (never a second wait on one that did not), with the redirect URI of the configuration.
 */
async function savedGmailClient(
  adapters: DoctorAdapters,
  reachable: DoctorDatabase | undefined,
  redirectUri: string | undefined,
): Promise<{ readonly clientId: string; readonly redirectUri: string } | undefined> {
  if (adapters.storedGmailClient !== undefined) return adapters.storedGmailClient();
  if (reachable?.storedGmailClientId === undefined || redirectUri === undefined) return undefined;
  const clientId = await reachable.storedGmailClientId();
  return clientId === undefined ? undefined : { clientId, redirectUri };
}

/** The widget bundle's configuration, or `undefined` when `TASUKE_VERSION` is malformed (the configuration check names it). */
function widgetBundleConfigOf(env: NodeJS.ProcessEnv): WidgetBundleConfig | undefined {
  try {
    return parseWidgetBundleEnv(env);
  } catch {
    return undefined;
  }
}

/**
 * Every check of `doctor`, in order, read-only but for the probes the checks write and delete. A check that needs what an earlier one found broken (the
 * configuration, the database) is skipped, never run on a guess.
 */
export async function runDoctor(env: NodeJS.ProcessEnv, adapters: DoctorAdapters): Promise<DoctorFinding[]> {
  const configuration = checkConfiguration(env);
  const { config } = configuration;
  const findings: DoctorFinding[] = [...configuration.findings];
  const guarded = (check: DoctorCheck, run: () => Promise<DoctorFinding[]> | DoctorFinding[]): Promise<DoctorFinding[]> => guardedCheck(check, run, adapters.checkTimeoutMs);
  findings.push(...(await guarded('secrets', () => checkGeneratedSecrets(env))));

  const uri = config.mongoUri;
  let database: DoctorDatabase | undefined;
  let info: MongoServerInfo | undefined;
  if (uri === undefined) {
    findings.push(...skipped('mongodb', 'SKIPPED_INVALID_CONFIGURATION'));
  } else {
    const mongo = await guarded('mongodb', async () => {
      // Built inside the guard: a connection string the driver refuses is a reported failure, never a crash of the whole run.
      database = adapters.database(uri, config.serverSelectionTimeoutMs ?? 5000);
      const result = await checkMongo(database);
      info = result.info;
      return result.findings;
    });
    findings.push(...mongo);
  }
  const noDatabase = uri === undefined ? 'SKIPPED_INVALID_CONFIGURATION' : 'SKIPPED_NO_DATABASE';
  const reachable = database !== undefined && info !== undefined ? database : undefined;
  const migrations = config.migrations;

  findings.push(...(reachable === undefined ? skipped('databases', noDatabase) : await guarded('databases', () => checkDatabases(reachable))));
  if (reachable === undefined) findings.push(...skipped('migrations', noDatabase));
  else if (migrations === undefined) findings.push(...skipped('migrations', 'SKIPPED_INVALID_CONFIGURATION'));
  else findings.push(...(await guarded('migrations', async () => checkMigrations(await reachable.recordedMigrations(), { migrations: adapters.migrations, allowDowngrade: migrations.allowDowngrade }))));
  const answered = info;
  findings.push(...(answered === undefined ? skipped('clock', noDatabase) : await guarded('clock', () => checkClock(answered))));

  const attachments = config.attachments;
  if (attachments === undefined) findings.push(...skipped('attachments', 'SKIPPED_INVALID_CONFIGURATION'));
  else if ((attachments.store === 'gridfs' || attachments.previous?.store === 'gridfs') && reachable === undefined) findings.push(...skipped('attachments', noDatabase));
  else {
    const timeoutMs = adapters.attachmentProbeTimeoutMs ?? PROBE_TIMEOUT_MS;
    const labels = { store: attachmentStoreLabel(attachments), ...(attachments.previous === undefined ? {} : { previousStore: attachmentStoreLabel(attachments.previous) }) };
    findings.push(...(await guarded('attachments', () => checkAttachmentStore(adapters.attachmentStore(attachments), { ...labels, clock: adapters.clock, timeoutMs }))));
  }

  const { malwareScanner } = config;
  const antivirus = malwareScanner === undefined ? undefined : adapters.antivirus(malwareScanner);
  if (antivirus === undefined) findings.push(...skipped('antivirus', 'SKIPPED_INVALID_CONFIGURATION'));
  else if (antivirus.isNone() || malwareScanner?.scanner !== 'clamav') findings.push(finding('antivirus', DoctorStatus.SKIP, 'ANTIVIRUS_OFF'));
  else findings.push(...(await guarded('antivirus', () => checkAntivirus(antivirus.unwrap(), { antivirus: antivirusLabel(malwareScanner), clock: adapters.clock }))));

  if (attachments === undefined) findings.push(...skipped('erasures', 'SKIPPED_INVALID_CONFIGURATION'));
  else if (reachable === undefined) findings.push(...skipped('erasures', noDatabase));
  else findings.push(...(await guarded('erasures', async () => checkErasures(await adapters.erasures(attachments), { inDatabase: attachments.store === 'gridfs' }))));

  const { s3 } = config.articleVideos ?? {};
  const videos = config.articleVideos === undefined ? undefined : adapters.articleVideoStore(config.articleVideos);
  if (videos === undefined) findings.push(...skipped('videos', 'SKIPPED_INVALID_CONFIGURATION'));
  else if (videos.isNone() || s3 === undefined) findings.push(finding('videos', DoctorStatus.SKIP, 'ARTICLE_VIDEOS_OFF'));
  else {
    const panel = config.publicUrl ?? undefined;
    findings.push(...(await guarded('videos', () => checkArticleVideos(videos.unwrap(), { store: attachmentStoreLabel({ store: 's3', s3 }), ...(panel === undefined ? {} : { panel }) }))));
  }

  const { transcribe } = config.captionGenerator ?? {};
  const generator = config.captionGenerator === undefined ? undefined : adapters.captionGenerator(config.captionGenerator);
  if (generator === undefined) findings.push(...skipped('captions', 'SKIPPED_INVALID_CONFIGURATION'));
  else if (generator.isNone() || transcribe === undefined) findings.push(finding('captions', DoctorStatus.SKIP, 'CAPTION_GENERATOR_OFF'));
  else findings.push(...(await guarded('captions', () => checkCaptionGenerator(generator.unwrap(), captionGeneratorLabel(transcribe)))));

  const providers = config.providers;
  findings.push(...(providers === undefined ? skipped('sign-in', 'SKIPPED_INVALID_CONFIGURATION') : await guarded('sign-in', () => checkSignInProviders(providers, adapters.discovery))));
  findings.push(
    ...(await guarded('mailboxes', async () => {
      const counts: MailboxCounts | undefined = reachable === undefined ? undefined : await reachable.mailboxCounts();
      const stored = config.gmail === undefined ? await savedGmailClient(adapters, reachable, config.gmailRedirectUri) : undefined;
      const gmail = config.gmail ?? (stored === undefined ? undefined : { ...stored, clientSecret: '' });
      return checkMailboxes(gmail, { sealing: config.sealing ?? false, counts, unavailable: noDatabase, ...(stored !== undefined && { saved: true }) });
    })),
  );
  findings.push(...(await guarded('public-url', () => checkPublicUrl(config.publicUrl, adapters.publicUrl, adapters.clock))));
  findings.push(...(await guarded('customer-public-url', () => checkPublicUrl(config.customerPublicUrl, adapters.publicUrl, adapters.clock, 'customer-public-url'))));
  for (const [check, urls] of [['status-public-urls', config.statusPublicUrls], ['academy-public-urls', config.academyPublicUrls]] as const) {
    const each = urls?.length === 0 ? [null] : (urls ?? [undefined]);
    findings.push(...(await guarded(check, async () => (await Promise.all(each.map((url) => checkPublicUrl(url, adapters.publicUrl, adapters.clock, check)))).flat())));
  }
  const widget = widgetBundleConfigOf(env);
  findings.push(...(widget === undefined ? skipped('widget', 'SKIPPED_INVALID_CONFIGURATION') : await guarded('widget', () => WIDGET_BUNDLE_FILES.flatMap((file) => checkWidgetBundle(widget, file, adapters.widgetBundle(widget.directory, file))))));
  return findings;
}
