import { randomUUID } from 'node:crypto';
import type { ArticleVideoFile, ArticleVideoStore, TemporaryAddress } from '../../knowledge/application/ports/article-videos.js';
import { TenantId } from '../../shared/kernel/tenant-id.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import { errorLabel } from './mongo.check.js';

/** The least that is an MP4. */
const FILE = Buffer.from('\0\0\0\x10ftypisom\0\0\x02\0', 'latin1');

/** What the store answered instead: the code of S3 (`AccessDenied`, `NoSuchBucket`), which says nothing of the address or of who signed it. */
class RefusedError extends Error {
  constructor(readonly answer: string) {
    super(answer);
  }
}

/** Does what an address says, as a browser would. */
async function follow({ method, url, headers }: TemporaryAddress, body?: Buffer): Promise<void> {
  const answer = await fetch(url, { method, headers, ...(body === undefined ? {} : { body }) });
  const text = await answer.text();
  if (!answer.ok) throw new RefusedError(/<Code>(\w+)<\/Code>/.exec(text)?.[1] ?? `HTTP ${answer.status}`);
}

const headersOf = ({ headers }: TemporaryAddress): string[] => Object.keys(headers).sort();

/** What the store answers a browser that asks whether a page of `panel` may use an address. */
async function letsIn(panel: string, address: TemporaryAddress): Promise<boolean> {
  const headers = headersOf(address);
  const answer = await fetch(address.url, {
    method: 'OPTIONS',
    headers: { origin: panel, 'access-control-request-method': address.method, ...(headers.length === 0 ? {} : { 'access-control-request-headers': headers.join(',') }) },
  });
  await answer.text();
  return answer.ok && [panel, '*'].includes(answer.headers.get('access-control-allow-origin') ?? '');
}

/** `fetch` keeps the error of the network as the cause of its own. */
const labelOf = (error: unknown): string => (error instanceof RefusedError ? error.answer : errorLabel(error instanceof Error && error.cause !== undefined ? error.cause : error));

/**
 * The store of the videos of the academy (ADR-0170 §1), by the way the browsers take: a small file goes in, is read and goes out through temporary addresses. Then the question a browser
 * asks first: does the CORS rule of the bucket let the panel send, and read what is there to join another audio to it (ADR-0179 §6)? `panel` is its address; without it (the panel and the
 * API in two names) that is left unasked.
 */
export async function checkArticleVideos(videos: ArticleVideoStore, { store, panel }: { readonly store: string; readonly panel?: string }): Promise<DoctorFinding[]> {
  const file: ArticleVideoFile = { tenantId: TenantId(randomUUID()), videoId: randomUUID(), quality: '480p' }; // of no organization there is
  const failuresOf = async (permission: string, attempt: () => Promise<void>): Promise<DoctorFinding[]> => {
    try {
      await attempt();
      return [];
    } catch (error) {
      return [finding('videos', DoctorStatus.FAIL, 'ARTICLE_VIDEO_STORE_FAILED', { store, permission, error: labelOf(error) })];
    }
  };
  const unsent = await failuresOf('s3:PutObject', async () => follow(await videos.uploadAddress(file, FILE.length), FILE));
  if (unsent.length > 0) return unsent;
  const unread = await failuresOf('s3:GetObject', async () => {
    await follow(await videos.watchAddress(file));
    if (!(await videos.arrived(file, FILE.length))) throw new RefusedError('NotAsSent');
  });
  const failures = [...unread, ...(await failuresOf('s3:DeleteObject', () => videos.delete(file.tenantId, file.videoId)))];
  if (failures.length > 0) return failures;
  if (panel === undefined) return [finding('videos', DoctorStatus.OK, 'ARTICLE_VIDEO_STORE_READY', { store })];

  const sending = await videos.uploadAddress(file, FILE.length);
  if (!(await letsIn(panel, sending))) return [finding('videos', DoctorStatus.FAIL, 'ARTICLE_VIDEO_CORS_MISSING', { store, panel, headers: headersOf(sending) })];
  // A bucket from before the audios: everything else works.
  if (!(await letsIn(panel, await videos.watchAddress(file)))) return [finding('videos', DoctorStatus.WARN, 'ARTICLE_VIDEO_CORS_READ_MISSING', { store, panel })];
  return [finding('videos', DoctorStatus.OK, 'ARTICLE_VIDEO_STORE_READY', { store, panel })];
}
