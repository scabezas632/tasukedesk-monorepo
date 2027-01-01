import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { FakeCaptionGenerator } from '../../../test/fakes/fake-caption-generator.js';
import { InMemoryArticleVideoStore } from '../../../test/fakes/in-memory-article-video.store.js';
import type { ProviderDiscovery } from '../../identity/application/ports/provider-discovery.js';
import type { ArticleVideoStore } from '../../knowledge/application/ports/article-videos.js';
import { None, Ok, Some } from '../../shared/kernel/result.js';
import { ScanStatus } from '../../ticketing/domain/attachment.js';
import { EICAR } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import type { AntivirusProbe } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import { DOCTOR_CHECKS } from '../doctor-finding.js';
import type { DoctorDatabase, MongoServerInfo, PublicUrlProbe } from '../doctor-ports.js';
import { runDoctor } from '../run-doctor.js';
import type { DoctorAdapters } from '../run-doctor.js';
import { installationEnv } from './doctor-env.fixture.js';

const NOW = new Date('2026-10-12T10:00:00.000Z');

const reachable: DoctorDatabase = {
  serverInfo: (): Promise<MongoServerInfo> => Promise.resolve({ version: '8.2.1', replicaSetName: 'rs0', roundTripMs: 3, serverTime: NOW, localTime: NOW, atlas: false }),
  tryTransaction: () => Promise.resolve(),
  databases: () => Promise.resolve(['tasuke_directory', 'tasuke']),
  probeWrite: () => Promise.resolve(),
  recordedMigrations: () => Promise.resolve([]),
  mailboxCounts: () => Promise.resolve({ connected: 0, notConnected: 0, disconnected: 0, readOnly: 0, failingMessages: 0 }),
};
const unreachable: DoctorDatabase = { ...reachable, serverInfo: () => Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND mongo'), { name: 'MongoServerSelectionError' })) };
const discovery: ProviderDiscovery = { discover: () => Promise.resolve(Ok({ authorizationEndpoint: 'https://a', tokenEndpoint: 'https://t', jwksUri: 'https://j' })) };
const publicUrl: PublicUrlProbe = { resolve: () => Promise.resolve(['203.0.113.10']), handshake: () => Promise.resolve({ validTo: new Date('2027-01-01T00:00:00.000Z') }) };

const adapters = (overrides: Partial<DoctorAdapters> = {}): DoctorAdapters => ({
  database: () => reachable,
  attachmentStore: () => ({ probe: () => Promise.resolve() }),
  antivirus: () => None,
  erasures: () => Promise.resolve({ erasures: 0, toReapply: 0, notCopied: 0 }),
  articleVideoStore: () => None,
  captionGenerator: () => None,
  discovery,
  publicUrl,
  clock: new FakeClock(NOW),
  migrations: [],
  widgetBundle: () => Some({ identity: new Uint8Array([1]), encoded: {}, hash: 'h' }),
  ...overrides,
});

describe('runDoctor', () => {
  it('reads the saved Gmail client from the directory only when the database answered, with the redirect URI of the configuration', async () => {
    let asked = 0;
    const storedGmailClientId = (): Promise<string> => ((asked += 1), Promise.resolve('saved.apps.googleusercontent.com'));
    const env = installationEnv({ PUBLIC_URL: 'https://desk.example.com' });

    const found = await runDoctor(env, adapters({ database: () => ({ ...reachable, storedGmailClientId }) }));
    expect(found.find((item) => item.check === 'mailboxes')).toMatchObject({ code: 'GMAIL_CLIENT_SAVED', facts: { clientId: 'saved.apps.googleusercontent.com', redirectUri: 'https://desk.example.com/mailboxes/callback' } });

    asked = 0;
    const down = await runDoctor(env, adapters({ database: () => ({ ...unreachable, storedGmailClientId }) }));
    expect(asked).toBe(0);
    expect(down.filter((item) => item.check === 'mailboxes').map((item) => item.code)).not.toContain('CHECK_CRASHED');
  });

  it('reports the Gmail client saved from the panel when the environment has none, and the environment\'s when it has one (ADR-0052 §5)', async () => {
    const saved = adapters({ storedGmailClient: () => Promise.resolve({ clientId: 'saved.apps.googleusercontent.com', redirectUri: 'https://desk.example.com/mailboxes/callback' }) });
    const fromPanel = await runDoctor(installationEnv(), saved);
    const fromEnvironment = await runDoctor(installationEnv({ GMAIL_OAUTH_CLIENT_ID: 'example.apps.googleusercontent.com', GMAIL_OAUTH_CLIENT_SECRET: 'gmail-secret' }), saved);

    expect(fromPanel.find((item) => item.check === 'mailboxes')).toEqual({ check: 'mailboxes', status: 'ok', code: 'GMAIL_CLIENT_SAVED', facts: { clientId: 'saved.apps.googleusercontent.com', redirectUri: 'https://desk.example.com/mailboxes/callback' } });
    expect(fromEnvironment.find((item) => item.check === 'mailboxes')?.code).toBe('GMAIL_CLIENT_CONFIGURED');
  });

  describe('the people who were erased (ADR-0191 §8)', () => {
    const inS3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'example-files', ATTACHMENT_S3_REGION: 'us-east-1' };
    const erasuresOf = async (status: { readonly erasures: number; readonly toReapply: number; readonly notCopied: number }, env: Record<string, string> = inS3, more: Partial<DoctorAdapters> = {}) =>
      (await runDoctor(installationEnv(env), adapters({ erasures: () => Promise.resolve(status), ...more }))).filter(({ check }) => check === 'erasures');

    it.each([
      ['nobody was', { erasures: 0, toReapply: 0, notCopied: 0 }, [{ status: 'skip', code: 'ERASURES_NONE' }]],
      ['the register is whole', { erasures: 3, toReapply: 0, notCopied: 0 }, [{ status: 'ok', code: 'ERASURE_REGISTER_READY', facts: { erasures: 3 } }]],
      ['a backup brought some back', { erasures: 3, toReapply: 2, notCopied: 0 }, [{ status: 'fail', code: 'ERASURES_TO_REAPPLY', facts: { erasures: 2 } }]],
      ['the copy of the register lacks some', { erasures: 3, toReapply: 0, notCopied: 1 }, [{ status: 'warn', code: 'ERASURES_NOT_COPIED', facts: { erasures: 1 } }]],
      [
        'both',
        { erasures: 3, toReapply: 1, notCopied: 1 },
        [
          { status: 'fail', code: 'ERASURES_TO_REAPPLY', facts: { erasures: 1 } },
          { status: 'warn', code: 'ERASURES_NOT_COPIED', facts: { erasures: 1 } },
        ],
      ],
    ])('says when %s', async (_name, status, expected) => {
      expect(await erasuresOf(status)).toEqual(expected.map((each) => ({ check: 'erasures', ...each })));
    });

    it('warns that the files, and the register with them, are in the database that a backup would restore', async () => {
      expect(await erasuresOf({ erasures: 1, toReapply: 0, notCopied: 0 }, {})).toEqual([{ check: 'erasures', status: 'warn', code: 'ERASURE_REGISTER_IN_DATABASE', facts: { erasures: 1 } }]);
    });

    it('asks nothing without the database, or without knowing where the files are', async () => {
      const never = { erasures: () => Promise.reject(new Error('asked')) };
      expect(await erasuresOf({ erasures: 1, toReapply: 1, notCopied: 0 }, inS3, { ...never, database: () => unreachable })).toEqual([{ check: 'erasures', status: 'skip', code: 'SKIPPED_NO_DATABASE' }]);
      expect(await erasuresOf({ erasures: 1, toReapply: 1, notCopied: 0 }, { ATTACHMENT_STORE: 'ftp' }, never)).toEqual([{ check: 'erasures', status: 'skip', code: 'SKIPPED_INVALID_CONFIGURATION' }]);
    });
  });

  it('runs every check, in order', async () => {
    const findings = await runDoctor(installationEnv({ GMAIL_OAUTH_CLIENT_ID: 'example.apps.googleusercontent.com', GMAIL_OAUTH_CLIENT_SECRET: 'gmail-secret' }), adapters());

    expect([...new Set(findings.map((item) => item.check))]).toEqual([...DOCTOR_CHECKS]);
    expect(findings.filter((item) => item.check === 'mailboxes').map((item) => item.code)).toEqual(['GMAIL_CLIENT_CONFIGURED', 'MAILBOXES_STATUS']);
    expect(findings.filter((item) => item.status !== 'ok')).toEqual([
      { check: 'antivirus', status: 'skip', code: 'ANTIVIRUS_OFF' },
      { check: 'erasures', status: 'skip', code: 'ERASURES_NONE' },
      { check: 'videos', status: 'skip', code: 'ARTICLE_VIDEOS_OFF' },
      { check: 'captions', status: 'skip', code: 'CAPTION_GENERATOR_OFF' },
      { check: 'customer-public-url', status: 'skip', code: 'CUSTOMER_PUBLIC_URL_UNSET' },
      { check: 'status-public-urls', status: 'skip', code: 'STATUS_PUBLIC_URLS_UNSET' },
      { check: 'academy-public-urls', status: 'skip', code: 'ACADEMY_PUBLIC_URLS_UNSET' },
    ]);
  });

  it('checks the address for the customers of an installation that keeps one', async () => {
    const findings = await runDoctor(installationEnv({ CUSTOMER_PUBLIC_URL: 'https://academia.example.com' }), adapters());

    expect(findings.filter((item) => item.code === 'PUBLIC_URL_READY').map(({ check, facts }) => [check, facts?.['host']])).toEqual([['public-url', 'desk.example.com'], ['customer-public-url', 'academia.example.com']]);
  });

  it('checks each domain for the status pages, and none when they are not valid (ADR-0173 §8)', async () => {
    const of = async (urls: string) => (await runDoctor(installationEnv({ STATUS_PUBLIC_URLS: urls }), adapters())).filter(({ check }) => check === 'status-public-urls').map(({ code, facts }) => [code, facts?.['host']]);

    expect(await of('https://status.example.com, https://status.example.org')).toEqual([['PUBLIC_URL_READY', 'status.example.com'], ['PUBLIC_URL_READY', 'status.example.org']]);
    expect(await of('https://status.example.com,https://status.example.org')).toEqual([['SKIPPED_INVALID_CONFIGURATION', undefined]]);
  });

  it('checks each domain for the portals of the academy too (ADR-0176 §2)', async () => {
    const findings = await runDoctor(installationEnv({ ACADEMY_PUBLIC_URLS: 'https://academy.example.com, https://academy.example.org' }), adapters());

    expect(findings.filter(({ check }) => check === 'academy-public-urls').map(({ code, facts }) => [code, facts?.['host']])).toEqual([['PUBLIC_URL_READY', 'academy.example.com'], ['PUBLIC_URL_READY', 'academy.example.org']]);
  });

  it('skips what needs the database when MongoDB does not answer, the GridFS store included', async () => {
    const findings = await runDoctor(installationEnv(), adapters({ database: () => unreachable }));

    const byCheck = Object.fromEntries(findings.map((item) => [item.check, `${item.status} ${item.code}`]));
    expect(byCheck).toMatchObject({
      mongodb: 'fail MONGO_UNREACHABLE',
      databases: 'skip SKIPPED_NO_DATABASE',
      migrations: 'skip SKIPPED_NO_DATABASE',
      clock: 'skip SKIPPED_NO_DATABASE',
      attachments: 'skip SKIPPED_NO_DATABASE',
      'sign-in': 'ok PROVIDER_DISCOVERED',
    });
  });

  it('probes both stores during a change of store, and skips them when the previous GridFS store has no database (ADR-0072 §4)', async () => {
    const env = installationEnv({ ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'example-bucket', ATTACHMENT_S3_REGION: 'us-east-1', ATTACHMENT_STORE_PREVIOUS: 'gridfs' });
    let probed: unknown;
    const found = await runDoctor(env, adapters({ attachmentStore: (config) => ((probed = config.previous), { probe: () => Promise.resolve() }) }));
    expect(probed).toEqual({ store: 'gridfs' });
    expect(found.find((item) => item.check === 'attachments')).toMatchObject({ code: 'ATTACHMENT_STORE_READY', facts: { store: 's3 (example-bucket, us-east-1)', previousStore: 'gridfs' } });

    const down = await runDoctor(env, adapters({ database: () => unreachable }));
    expect(down.find((item) => item.check === 'attachments')).toMatchObject({ status: 'skip', code: 'SKIPPED_NO_DATABASE' });
  });

  it('checks the store of the videos of articles from the address of the panel, and skips it when it is not valid (ADR-0170 §1)', async () => {
    const videos = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'example-videos', ARTICLE_VIDEO_S3_REGION: 'us-east-1' };
    const broken: ArticleVideoStore = Object.assign(new InMemoryArticleVideoStore(), { uploadAddress: () => Promise.reject(Object.assign(new Error('no answer'), { code: 'ECONNREFUSED' })) });
    const found = await runDoctor(installationEnv(videos), adapters({ articleVideoStore: (config) => (config.s3?.bucket === 'example-videos' ? Some(broken) : None) }));
    expect(found.find((item) => item.check === 'videos')).toMatchObject({ status: 'fail', code: 'ARTICLE_VIDEO_STORE_FAILED', facts: { store: 's3 (example-videos, us-east-1)' } });

    const invalid = await runDoctor(installationEnv({ ...videos, ARTICLE_VIDEO_S3_REGION: '' }), adapters());
    expect(invalid.find((item) => item.check === 'videos')).toEqual({ check: 'videos', status: 'skip', code: 'SKIPPED_INVALID_CONFIGURATION' });
  });

  it('checks the service that writes the subtitles where there is one, and skips it when it is not valid (ADR-0179 §7)', async () => {
    const env = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'example-videos', ARTICLE_VIDEO_S3_REGION: 'us-east-1', ARTICLE_CAPTIONS_GENERATOR: 'transcribe' };
    const service = adapters({ captionGenerator: (config) => (config.transcribe?.bucket === 'example-videos' ? Some(new FakeCaptionGenerator()) : None) });
    const captionsOf = async (more: Record<string, string>) => (await runDoctor(installationEnv({ ...env, ...more }), service)).filter(({ check }) => check === 'captions');
    expect(await captionsOf({})).toEqual([{ check: 'captions', status: 'ok', code: 'CAPTION_GENERATOR_READY', facts: { service: 'Amazon Transcribe (us-east-1)' } }]);
    expect(await captionsOf({ ARTICLE_CAPTIONS_GENERATOR: 'whisper' })).toEqual([{ check: 'captions', status: 'skip', code: 'SKIPPED_INVALID_CONFIGURATION' }]);
  });

  it('checks the antivirus where there is one, and skips it when its configuration is not valid (ADR-0193 §7)', async () => {
    const probe: AntivirusProbe = {
      scan: (content) => Promise.resolve(content === EICAR ? ScanStatus.INFECTED : ScanStatus.UNSCANNABLE),
      signaturesDate: () => Promise.resolve(NOW),
    };
    const withClamAv = adapters({ antivirus: (config) => (config.scanner === 'clamav' ? Some(probe) : None) });
    const antivirusOf = async (more: Record<string, string>) => (await runDoctor(installationEnv({ MALWARE_SCANNER: 'clamav', CLAMAV_HOST: 'clamav', ...more }), withClamAv)).filter(({ check }) => check === 'antivirus');
    expect(await antivirusOf({})).toEqual([{ check: 'antivirus', status: 'ok', code: 'ANTIVIRUS_READY', facts: { antivirus: 'ClamAV (clamav:3310)', signatureDays: 0 } }]);
    expect(await antivirusOf({ CLAMAV_HOST: '' })).toEqual([{ check: 'antivirus', status: 'skip', code: 'SKIPPED_INVALID_CONFIGURATION' }]);
  });

  it('skips the checks whose configuration is invalid, and never opens a database without a valid URI', async () => {
    let opened = false;
    const findings = await runDoctor(installationEnv({ MONGODB_URI: 'nope', AGENT_IDENTITY_PROVIDERS: '[' }), adapters({ database: () => ((opened = true), reachable) }));

    expect(opened).toBe(false);
    expect(findings.filter((item) => item.code === 'SKIPPED_INVALID_CONFIGURATION').map((item) => item.check)).toEqual(['mongodb', 'databases', 'migrations', 'clock', 'attachments', 'erasures', 'sign-in']);
  });

  it('reports a database that cannot even be built (a connection string the driver refuses) as a failure, and skips what needs it', async () => {
    const findings = await runDoctor(
      installationEnv(),
      adapters({
        database: () => {
          throw new TypeError('bad uri mongodb://user:hunter2@db');
        },
      }),
    );

    const byCheck = Object.fromEntries(findings.map((item) => [item.check, `${item.status} ${item.code}`]));
    expect(byCheck).toMatchObject({ mongodb: 'fail CHECK_CRASHED', databases: 'skip SKIPPED_NO_DATABASE', clock: 'skip SKIPPED_NO_DATABASE' });
    expect(JSON.stringify(findings)).not.toContain('hunter2');
  });

  it('reports a clock check that throws on a strange server answer', async () => {
    const strange: DoctorDatabase = { ...reachable, serverInfo: () => Promise.resolve({ version: '8.2.1', replicaSetName: 'rs0', roundTripMs: 3, serverTime: {} as Date, localTime: NOW, atlas: false }) };

    const findings = await runDoctor(installationEnv(), adapters({ database: () => strange }));

    expect(findings.find((item) => item.check === 'clock')).toMatchObject({ status: 'fail', code: 'CHECK_CRASHED' });
  });

  it('bounds every check: one that never answers is reported as timed out and the next still runs', async () => {
    const silent: PublicUrlProbe = { resolve: () => new Promise<string[]>(() => undefined), handshake: () => new Promise(() => undefined) };

    const findings = await runDoctor(installationEnv(), adapters({ publicUrl: silent, checkTimeoutMs: 20 }));

    expect(findings.find((item) => item.check === 'public-url')).toEqual({ check: 'public-url', status: 'fail', code: 'CHECK_TIMED_OUT', facts: { timeoutMs: 20 } });
  });

  it('reports a check that crashed instead of stopping the others', async () => {
    const findings = await runDoctor(installationEnv(), adapters({ database: () => ({ ...reachable, databases: () => Promise.reject(new TypeError('boom at mongodb://user:hunter2@db')) }) }));

    expect(findings.find((item) => item.check === 'databases')).toEqual({ check: 'databases', status: 'fail', code: 'CHECK_CRASHED', facts: { error: 'TypeError' } });
    expect(findings.find((item) => item.check === 'public-url')?.status).toBe('ok');
    expect(JSON.stringify(findings)).not.toContain('hunter2');
  });
});

describe('runDoctor and the files of the widget', () => {
  it('checks both and warns about the one that is missing (ADR-0170 §8)', async () => {
    const findings = await runDoctor(installationEnv(), adapters({ widgetBundle: (_, file) => (file === 'tasuke-widget.js' ? Some({ identity: new Uint8Array([1]), encoded: {}, hash: 'h' }) : None) }));
    expect(findings.filter((found) => found.check === 'widget')).toMatchObject([
      { code: 'WIDGET_BUNDLE_READY', facts: { file: 'tasuke-widget.js' } },
      { status: 'warn', code: 'WIDGET_BUNDLE_MISSING', facts: { file: 'tasuke-academy.js' } },
    ]);
  });
});
