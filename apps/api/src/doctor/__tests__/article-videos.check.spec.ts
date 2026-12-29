import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { FakeS3Server } from '../../../test/support/fake-s3-server.js';
import type { S3Operation } from '../../../test/support/fake-s3-server.js';
import { videoBucket } from '../../../test/support/video-bucket.js';
import { articleVideoStoreOf } from '../../knowledge/infrastructure/article-videos/article-video-store.config.js';
import { checkArticleVideos } from '../checks/article-videos.check.js';

const PANEL = 'https://desk.example.com';
const store = 's3 (tasuke-videos, eu-west-1)';

/** ADR-0170 §1: against a server that checks the temporary addresses and the CORS rule as S3 does. */
describe('the check of the videos of articles', () => {
  const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
  const { server, config } = videoBucket(() => clock.now());
  const check = (panel?: string) => checkArticleVideos(articleVideoStoreOf(config, clock).unwrap(), { store, ...(panel === undefined ? {} : { panel }) });
  afterEach(() => {
    server.reset();
  });

  it('passes when a file goes in, is read and goes out through its addresses, and the panel may send', async () => {
    server.origins.add(PANEL);

    expect(await check(PANEL)).toEqual([{ check: 'videos', status: 'ok', code: 'ARTICLE_VIDEO_STORE_READY', facts: { store, panel: PANEL } }]);
    expect(server.puts).toHaveLength(1);
    expect(server.keys()).toEqual([]);
  });

  it('says nothing of the panel when its address is not known', async () => {
    expect(await check()).toEqual([{ check: 'videos', status: 'ok', code: 'ARTICLE_VIDEO_STORE_READY', facts: { store } }]);
  });

  it('fails a bucket whose CORS rule leaves the panel out, and says what the rule needs', async () => {
    server.origins.add('https://other.example.com');

    expect(await check(PANEL)).toEqual([{ check: 'videos', status: 'fail', code: 'ARTICLE_VIDEO_CORS_MISSING', facts: { store, panel: PANEL, headers: ['content-type', 'if-none-match'] } }]);
    expect(server.keys()).toEqual([]);
  });

  it('warns of a rule from before the audios, which lets the panel send and not read (ADR-0179 §6)', async () => {
    server.origins.add(PANEL);
    server.methods.delete('GET');

    expect(await check(PANEL)).toEqual([{ check: 'videos', status: 'warn', code: 'ARTICLE_VIDEO_CORS_READ_MISSING', facts: { store, panel: PANEL } }]);
    expect(server.keys()).toEqual([]);
  });

  it.each<[S3Operation[], string[], number]>([
    [['PUT'], ['s3:PutObject'], 0],
    [['GET'], ['s3:GetObject'], 0],
    [['DELETE'], ['s3:DeleteObject'], 1],
    [['GET', 'DELETE'], ['s3:GetObject', 's3:DeleteObject'], 1],
  ])('names every permission the role lacks (%s)', async (denied, permissions, left) => {
    server.origins.add(PANEL);
    for (const operation of denied) server.deny.add(operation);

    expect(await check(PANEL)).toEqual(permissions.map((permission) => ({ check: 'videos', status: 'fail', code: 'ARTICLE_VIDEO_STORE_FAILED', facts: { store, permission, error: 'AccessDenied' } })));
    expect(server.keys()).toHaveLength(left);
  });

  it('fails a store that nothing reaches, by the code of the network', async () => {
    const gone = new FakeS3Server();
    const endpoint = await gone.start();
    await gone.stop();
    const nowhere = articleVideoStoreOf({ s3: { ...config.s3, endpoint } }, clock).unwrap();

    expect(await checkArticleVideos(nowhere, { store, panel: PANEL })).toEqual([
      { check: 'videos', status: 'fail', code: 'ARTICLE_VIDEO_STORE_FAILED', facts: { store, permission: 's3:PutObject', error: expect.stringContaining('ECONNREFUSED') as string } },
    ]);
  });
});
