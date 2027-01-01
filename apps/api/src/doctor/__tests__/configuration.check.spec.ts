import { describe, expect, it } from 'vitest';
import { checkConfiguration } from '../checks/configuration.check.js';
import { installationEnv } from './doctor-env.fixture.js';

describe('the configuration check', () => {
  it('accepts the environment the API would boot with and says which features are on', () => {
    const { findings, config } = checkConfiguration(installationEnv());

    expect(findings).toEqual([
      {
        check: 'configuration',
        status: 'ok',
        code: 'CONFIG_VALID',
        facts: {
          tenancyMode: 'single',
          publicUrl: 'https://desk.example.com',
          signInProviders: ['google (GOOGLE_WORKSPACE)'],
          firstAdministrator: 'setup code',
          attachmentStore: 'gridfs',
          secretSealing: true,
          scheduler: true,
          migrationsAutoRun: true,
          trustedProxies: 1,
          gmailClient: false,
          linearClient: false,
          linearWebhooks: false,
          metrics: false,
        },
      },
    ]);
    expect(config.mongoUri).toBeDefined();
    expect(config.publicUrl).toBe('https://desk.example.com');
    expect(config.providers?.map((provider) => provider.name)).toEqual(['google']);
    expect(config.attachments?.store).toBe('gridfs');
    expect(config.sealing).toBe(true);
    expect(config.gmail).toBeUndefined();
  });

  it('reads the address for the customers, which is none unless it is set, and refuses that of the installation (ADR-0170 §8)', () => {
    const { findings, config } = checkConfiguration(installationEnv({ CUSTOMER_PUBLIC_URL: 'https://academia.example.com' }));

    expect(findings[0]?.facts).toMatchObject({ customerPublicUrl: 'https://academia.example.com' });
    expect(config.customerPublicUrl).toBe('https://academia.example.com');
    expect(checkConfiguration(installationEnv()).config.customerPublicUrl).toBeNull();
    const same = checkConfiguration(installationEnv({ CUSTOMER_PUBLIC_URL: 'https://desk.example.com' }));
    expect(same.findings[0]).toMatchObject({ code: 'CONFIG_INVALID', facts: { variables: ['CUSTOMER_PUBLIC_URL'], where: ['CUSTOMER_PUBLIC_URL: the same host as PUBLIC_URL'] } });
    expect(same.config.customerPublicUrl).toBeUndefined();
  });

  it('reads the domains for the status pages, none unless they are set, and names the entry it refuses (ADR-0173 §8)', () => {
    const urls = ['https://status.example.com', 'https://status.example.org'];
    const { findings, config } = checkConfiguration(installationEnv({ STATUS_PUBLIC_URLS: urls.join(', ') }));

    expect(findings[0]?.facts).toMatchObject({ statusPublicUrls: urls });
    expect(config.statusPublicUrls).toEqual(urls);
    const without = checkConfiguration(installationEnv());
    expect([without.config.statusPublicUrls, without.findings[0]?.facts?.['statusPublicUrls']]).toEqual([[], undefined]);
    const same = checkConfiguration(installationEnv({ STATUS_PUBLIC_URLS: 'https://status.example.com, https://desk.example.com' }));
    expect(same.findings[0]).toMatchObject({ code: 'CONFIG_INVALID', facts: { variables: ['STATUS_PUBLIC_URLS'], where: ['STATUS_PUBLIC_URLS: entry 2: the same host as PUBLIC_URL'] } });
    expect(same.config.statusPublicUrls).toBeUndefined();
  });

  it('reads the domains for the portals of the academy, none unless they are set, and names the entry it refuses (ADR-0176 §2)', () => {
    const urls = ['https://academy.example.com', 'https://academy.example.org'];
    const { findings, config } = checkConfiguration(installationEnv({ ACADEMY_PUBLIC_URLS: urls.join(', ') }));

    expect(findings[0]?.facts).toMatchObject({ academyPublicUrls: urls });
    expect(config.academyPublicUrls).toEqual(urls);
    expect(checkConfiguration(installationEnv()).config.academyPublicUrls).toEqual([]);
    const same = checkConfiguration(installationEnv({ CUSTOMER_PUBLIC_URL: urls[0], ACADEMY_PUBLIC_URLS: urls.join(', ') }));
    expect(same.findings[0]).toMatchObject({ code: 'CONFIG_INVALID', facts: { variables: ['ACADEMY_PUBLIC_URLS'], where: ['ACADEMY_PUBLIC_URLS: entry 1: the same host as CUSTOMER_PUBLIC_URL'] } });
  });

  it('reads the Gmail client, its redirect URI derived from PUBLIC_URL', () => {
    const { findings, config } = checkConfiguration(installationEnv({ GMAIL_OAUTH_CLIENT_ID: 'example.apps.googleusercontent.com', GMAIL_OAUTH_CLIENT_SECRET: 'gmail-secret' }));

    expect(findings[0]?.facts).toMatchObject({ gmailClient: true });
    expect(config.gmail?.redirectUri).toBe('https://desk.example.com/mailboxes/callback');
    expect(JSON.stringify(findings)).not.toContain('gmail-secret');
  });

  it('says whether the Linear OAuth app and its webhooks are configured (ADR-0124 §1, §7), never the secrets', () => {
    const { findings } = checkConfiguration(
      installationEnv({ LINEAR_OAUTH_CLIENT_ID: 'linear-client', LINEAR_OAUTH_CLIENT_SECRET: 'linear-oauth-secret', LINEAR_WEBHOOK_SECRET: 'lin_wh_webhook-secret' }),
    );

    expect(findings[0]?.facts).toMatchObject({ linearClient: true, linearWebhooks: true });
    expect(JSON.stringify(findings)).not.toMatch(/linear-oauth-secret|lin_wh_webhook-secret/);
  });

  it('names every invalid variable, never its value, and keeps the parts that parsed', () => {
    const { findings, config } = checkConfiguration(installationEnv({ MONGODB_URI: 'postgres://user:hunter2@db', ATTACHMENT_STORE: 'ftp', PUBLIC_URL: 'http://desk.example.com' }));

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ check: 'configuration', status: 'fail', code: 'CONFIG_INVALID' });
    expect(findings[0]?.facts?.['variables']).toEqual(expect.arrayContaining(['MONGODB_URI', 'ATTACHMENT_STORE', 'PUBLIC_URL']));
    expect(JSON.stringify(findings)).not.toContain('hunter2');
    expect(config.mongoUri).toBeUndefined();
    expect(config.migrations).toBeDefined();
  });

  it('reports the first administrator named in the environment and an S3 store with its bucket', () => {
    const { findings } = checkConfiguration(
      installationEnv({
        BOOTSTRAP_ADMIN_PROVIDER: 'google',
        BOOTSTRAP_ADMIN_SUBJECT: '100000000000000000000',
        BOOTSTRAP_ADMIN_NAME: 'Example Admin',
        ATTACHMENT_STORE: 's3',
        ATTACHMENT_S3_BUCKET: 'example-bucket',
        ATTACHMENT_S3_REGION: 'us-east-1',
      }),
    );

    expect(findings[0]?.facts).toMatchObject({ firstAdministrator: 'BOOTSTRAP_ADMIN_*', attachmentStore: 's3 (example-bucket, us-east-1)' });
    expect(JSON.stringify(findings)).not.toContain('100000000000000000000');
  });

  it('names the store of the videos of articles, apart from the attachments\', and none without it (ADR-0170 §1)', () => {
    const videos = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'example-videos', ARTICLE_VIDEO_S3_REGION: 'us-east-1' };
    const { findings, config } = checkConfiguration(installationEnv(videos));
    expect(findings[0]?.facts).toMatchObject({ attachmentStore: 'gridfs', articleVideoStore: 's3 (example-videos, us-east-1)' });
    expect(config.articleVideos?.s3?.bucket).toBe('example-videos');
    expect(checkConfiguration(installationEnv()).findings[0]?.facts).not.toHaveProperty('articleVideoStore');
    expect(checkConfiguration(installationEnv({ ...videos, ARTICLE_VIDEO_S3_BUCKET: '' })).findings[0]?.facts).toMatchObject({ variables: ['ARTICLE_VIDEO_S3_BUCKET'] });
  });

  it('names the service that writes the subtitles, which needs the videos in S3 of AWS (ADR-0179 §7)', () => {
    const videos = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'example-videos', ARTICLE_VIDEO_S3_REGION: 'us-east-1' };
    const factsWith = (env: Record<string, string>) => checkConfiguration(installationEnv(env)).findings[0]?.facts;
    expect(factsWith({ ...videos, ARTICLE_CAPTIONS_GENERATOR: 'transcribe' })).toMatchObject({ captionGenerator: 'Amazon Transcribe (us-east-1)' });
    expect(factsWith(videos)).not.toHaveProperty('captionGenerator');
    expect(factsWith({ ARTICLE_CAPTIONS_GENERATOR: 'transcribe' })).toMatchObject({ variables: ['ARTICLE_CAPTIONS_GENERATOR'] });
  });

  it('names the antivirus where there is one (ADR-0193 §1)', () => {
    const factsWith = (env: Record<string, string>) => checkConfiguration(installationEnv(env)).findings[0]?.facts;
    expect(factsWith({ MALWARE_SCANNER: 'clamav', CLAMAV_HOST: 'clamav' })).toMatchObject({ antivirus: 'ClamAV (clamav:3310)' });
    expect(factsWith({})).not.toHaveProperty('antivirus');
    expect(factsWith({ MALWARE_SCANNER: 'clamav' })).toMatchObject({ variables: ['CLAMAV_HOST'] });
  });

  it('reports the previous attachment store during a change of store, and none otherwise (ADR-0072 §4)', () => {
    const s3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'example-bucket', ATTACHMENT_S3_REGION: 'us-east-1' };
    expect(checkConfiguration(installationEnv({ ...s3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' })).findings[0]?.facts).toMatchObject({ attachmentStore: 's3 (example-bucket, us-east-1)', previousAttachmentStore: 'gridfs' });
    expect(checkConfiguration(installationEnv(s3)).findings[0]?.facts).not.toHaveProperty('previousAttachmentStore');
  });

  it('says whether the operational metrics are on, and names a metrics port the boot would refuse (SP-14)', () => {
    expect(checkConfiguration(installationEnv({ METRICS_ENABLED: 'true' })).findings[0]?.facts).toMatchObject({ metrics: true });
    expect(checkConfiguration(installationEnv({ METRICS_ENABLED: 'true', METRICS_PORT: '3000' })).findings[0]?.facts).toMatchObject({ variables: ['METRICS_PORT'] });
  });

  it('says the position of a bad entry of a list variable', () => {
    const { findings } = checkConfiguration(installationEnv({ TRUSTED_PROXIES: '10.0.0.0/24,not-an-address' }));

    expect(findings[0]?.facts).toMatchObject({ variables: ['TRUSTED_PROXIES'], where: ['TRUSTED_PROXIES: entry 2'] });
  });
});
