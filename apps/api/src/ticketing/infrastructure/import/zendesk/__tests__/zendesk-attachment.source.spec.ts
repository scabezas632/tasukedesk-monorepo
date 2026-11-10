import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { ImportAttachmentUnavailableError } from '../../../../application/ports/import-attachment.source.js';
import { ZendeskAttachmentSource } from '../zendesk-attachment.source.js';
import { ZendeskClient } from '../zendesk.client.js';
import { CONNECTION, EXPECTED_AUTHORIZATION, FakeZendesk, at, brokenBody, bytes, cdnFile, fakeSleeper, json, redirect } from './fake-zendesk.js';

const OWN_URL = 'https://acme.zendesk.com/attachments/token/abc/?name=screen.png';
const CDN_URL = 'https://cdn.zdusercontent.example/files/abc';
const CONTENT = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const ref = (size = CONTENT.length) => ({ sourceId: '77', fileName: 'screen.png', contentType: 'image/png', size });

describe('ZendeskAttachmentSource', () => {
  let zendesk: FakeZendesk;
  let source: ZendeskAttachmentSource;

  beforeEach(() => {
    const clock = new FakeClock();
    zendesk = new FakeZendesk();
    source = new ZendeskAttachmentSource(new ZendeskClient(CONNECTION, { clock, sleep: fakeSleeper(clock).sleep, fetchImpl: zendesk.fetch }));
  });

  it('downloads a remembered file from the account with its credentials', async () => {
    zendesk.on(at('/attachments/token/abc/'), bytes(CONTENT));
    source.remember('77', OWN_URL);

    const result = await source.open(ref());

    expect(result.unwrap()).toEqual(CONTENT);
    expect(zendesk.requests[0]?.headers.get('authorization')).toBe(EXPECTED_AUTHORIZATION);
  });

  it('follows a redirect to another host without the credentials', async () => {
    zendesk.on(at('/attachments/token/abc/'), redirect(CDN_URL)).on(at('/files/abc', {}, 'cdn.zdusercontent.example'), cdnFile(CONTENT));
    source.remember('77', OWN_URL);

    const result = await source.open(ref());

    expect(result.unwrap()).toEqual(CONTENT);
    expect(zendesk.requests.map((request) => [request.url.host, request.headers.has('authorization')])).toEqual([
      ['acme.zendesk.com', true],
      ['cdn.zdusercontent.example', false],
    ]);
  });

  it('never sends the credentials to a file that lives on another host', async () => {
    zendesk.on(at('/files/abc', {}, 'cdn.zdusercontent.example'), cdnFile(CONTENT));
    source.remember('77', CDN_URL);

    expect((await source.open(ref())).isOk()).toBe(true);
    expect(zendesk.requests[0]?.headers.has('authorization')).toBe(false);
  });

  it('never sends the credentials to a look-alike host', async () => {
    zendesk.on(() => true, bytes(CONTENT));
    source.remember('77', 'https://acme.zendesk.com.evil.example/attachments/x');

    await source.open(ref());

    expect(zendesk.requests[0]?.headers.has('authorization')).toBe(false);
  });

  it('refuses a file that is not served over https', async () => {
    source.remember('77', 'http://acme.zendesk.com/attachments/token/abc/');

    const result = await source.open(ref());

    expect(result.unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
    expect(zendesk.requests).toHaveLength(0);
  });

  it('refuses a download larger than the size Zendesk declared', async () => {
    zendesk.on(at('/attachments/token/abc/'), bytes(CONTENT));
    source.remember('77', OWN_URL);

    expect((await source.open(ref(4))).unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
  });

  it('refuses a download that announces more bytes than declared', async () => {
    zendesk.on(at('/attachments/token/abc/'), bytes(CONTENT, 200, { 'content-length': '999999' }));
    source.remember('77', OWN_URL);

    expect((await source.open(ref())).unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
  });

  it('answers unavailable for a file it was never told about', async () => {
    expect((await source.open(ref())).unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
    expect(zendesk.requests).toHaveLength(0);
  });

  it('answers unavailable when the file is gone', async () => {
    zendesk.on(at('/attachments/token/abc/'), json({}, 404));
    source.remember('77', OWN_URL);

    expect((await source.open(ref())).unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
  });

  it('answers unavailable when the connection breaks while the file is read', async () => {
    zendesk.on(at('/attachments/token/abc/'), brokenBody());
    source.remember('77', OWN_URL);

    const result = await source.open(ref());

    expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
  });

  it('stops following a chain of redirects', async () => {
    zendesk.on(at('/attachments/token/abc/'), redirect(OWN_URL));
    source.remember('77', OWN_URL);

    expect((await source.open(ref())).unwrapErr()).toBeInstanceOf(ImportAttachmentUnavailableError);
    expect(zendesk.requests.length).toBeLessThanOrEqual(6);
  });
});
