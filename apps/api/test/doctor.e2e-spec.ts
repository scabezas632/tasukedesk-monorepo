import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { generatedKeys } from '../src/doctor/__tests__/doctor-env.fixture.js';
import { runDoctorCommand } from '../src/doctor/doctor.command.js';
import { DOCTOR_PROBES_COLLECTION } from '../src/doctor/mongo-doctor-database.js';
import { runMigrateCommand } from '../src/shared/infrastructure/migrations/migrate.command.js';
import { videoBucket } from './support/video-bucket.js';

/** `node dist/main.js doctor` (the image's `doctor` role) against the replica set of the test run: no network beyond it, nothing left behind. */
describe('doctor', () => {
  const dbName = `t_${randomUUID().replaceAll('-', '')}`;
  let uri: string;

  const uriFor = (database: string): string => {
    const url = new URL(inject('mongoUri'));
    url.pathname = `/${database}`;
    return url.toString();
  };

  const env = (overrides: Record<string, string> = {}): NodeJS.ProcessEnv => ({
    MONGODB_URI: uri,
    // Port-forward mode: no DNS or TLS to check, and a bridge provider: no discovery document to fetch.
    PUBLIC_URL: 'http://localhost:3001',
    AGENT_IDENTITY_PROVIDERS: JSON.stringify([{ name: 'products', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', audience: 'tasuke-agent' }]),
    // ADR-0113 §3: a bundle where the image would carry it (the default /app/widget does not exist here).
    WIDGET_BUNDLE_DIR: fileURLToPath(new URL('./support/widget-bundle/', import.meta.url)),
    ...generatedKeys(),
    ...overrides,
  });

  const run = async (args: string[], environment: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> => {
    let output = '';
    const code = await runDoctorCommand(args, environment, { write: (text: string) => (output += text) });
    return { code, output };
  };

  beforeAll(async () => {
    uri = uriFor(dbName);
    const saved = process.env['MONGODB_URI'];
    process.env['MONGODB_URI'] = uri;
    try {
      await runMigrateCommand();
    } finally {
      if (saved === undefined) delete process.env['MONGODB_URI'];
      else process.env['MONGODB_URI'] = saved;
    }
  });

  afterAll(async () => {
    const connection = await mongoose.createConnection(uri).asPromise();
    await connection.useDb(`${dbName}_directory`).dropDatabase();
    await connection.dropDatabase();
    await connection.close();
  });

  it('passes on a migrated installation and leaves no probe behind', async () => {
    const { code, output } = await run([], env());

    expect(output).toContain('(MONGO_READY)');
    expect(output).toContain('(DATABASE_WRITABLE)');
    expect(output).toContain('(MIGRATIONS_UP_TO_DATE)');
    expect(output).toContain('(ATTACHMENT_STORE_READY)');
    expect(output).toContain('(ARTICLE_VIDEOS_OFF)');
    expect(output).toContain('(CAPTION_GENERATOR_OFF)');
    expect(output).toContain('(PUBLIC_URL_LOCAL)');
    expect(output).toContain('(WIDGET_BUNDLE_READY)');
    expect(JSON.parse(output.trimEnd().split('\n').at(-1)?.replace('DOCTOR_SUMMARY ', '') ?? '')).toMatchObject({ status: 'ok', exitCode: 0 });
    expect(code).toBe(0);
    const connection = await mongoose.createConnection(uri).asPromise();
    try {
      expect(await connection.db?.listCollections({ name: DOCTOR_PROBES_COLLECTION }).toArray()).toEqual([]);
    } finally {
      await connection.close();
    }
  });

  it('never prints a secret value', async () => {
    const environment = env();
    const { output } = await run([], environment);

    for (const variable of ['AGENT_TOKEN_SIGNING_KEY', 'AGENT_SESSION_TOKEN_SECRET', 'SECRET_SEALING_KEYS']) expect(output).not.toContain(environment[variable] ?? '');
    expect(output).not.toContain(uri);
  });

  it('fails with exit 1 when MongoDB does not answer, without echoing the connection string', async () => {
    const { code, output } = await run([], env({ MONGODB_URI: 'mongodb://tasuke:hunter2@127.0.0.1:1/tasuke', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '300' }));

    expect(code).toBe(1);
    expect(output).toContain('(MONGO_UNREACHABLE)');
    expect(output).not.toContain('hunter2');
  });

  it('exits 2 on warnings only, and 0 with --allow-warnings (helm test)', async () => {
    const environment = env({ AGENT_IDENTITY_PROVIDERS: '' });

    expect((await run([], environment)).code).toBe(2);
    expect((await run(['--allow-warnings'], environment)).code).toBe(0);
  });

  it('refuses an unknown argument', async () => {
    expect((await run(['--fix'], env())).code).toBe(64);
  });

  describe('with a store for the videos of the articles (ADR-0170 §1)', () => {
    const { server, config } = videoBucket(() => new Date());
    const withVideos = (): NodeJS.ProcessEnv =>
      env({ ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: config.s3.bucket, ARTICLE_VIDEO_S3_REGION: config.s3.region, ARTICLE_VIDEO_S3_ENDPOINT: config.s3.endpoint });

    it('fails while the bucket does not let the panel in', async () => {
      const { code, output } = await run([], withVideos());

      expect(output).toContain('(ARTICLE_VIDEO_CORS_MISSING)');
      expect(output).not.toContain('X-Amz-Signature');
      expect(code).toBe(1);
    });

    it('passes once it does, and leaves nothing in the bucket', async () => {
      server.origins.add('http://localhost:3001');
      const { code, output } = await run([], withVideos());

      expect(output).toContain('(ARTICLE_VIDEO_STORE_READY)');
      expect(code).toBe(0);
      expect(server.keys()).toEqual([]);
    });
  });
});
