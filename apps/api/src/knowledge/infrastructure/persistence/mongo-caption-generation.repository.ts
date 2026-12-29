import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CaptionGenerationRepository } from '../../domain/caption-generation.repository.js';
import type { CaptionGeneration, CaptionGenerationEnd, CaptionGenerationState } from '../../domain/caption-generation.js';
import type { ArticleVideoDoc, CaptionGenerationDoc } from './article-video.schema.js';

/** Fails loudly on a row that says something else: nobody writes one. */
function stateOf({ status, captionsId, reason }: CaptionGenerationDoc): CaptionGenerationState {
  if (status === 'WRITING') return { status };
  if (status === 'READY' && captionsId !== null) return { status, captionsId: fromBinary(captionsId) };
  if (status === 'FAILED' && reason !== null) return { status, reason };
  throw new Error('A stored caption generation without how it ended');
}

const endToDoc = (state: CaptionGenerationState): Pick<CaptionGenerationDoc, 'status' | 'captionsId' | 'reason'> => ({
  status: state.status,
  captionsId: state.status === 'READY' ? toBinary(state.captionsId) : null,
  reason: state.status === 'FAILED' ? state.reason : null,
});

/** ADR-0179 §7: in the row of each video (`article_videos.generation`), behind the tenant chokepoint. */
export class MongoCaptionGenerationRepository implements CaptionGenerationRepository {
  constructor(private readonly videos: TenantScopedCollection<ArticleVideoDoc>) {}

  async find(productId: string, videoId: string): Promise<Option<CaptionGeneration>> {
    const video = videoOf(productId, videoId);
    const doc = video === undefined ? null : await this.videos.findOne(video);
    if (doc?.generation === undefined || doc.generation === null) return None;
    const { id, language, requestedAt, requestedBy } = doc.generation;
    return Some({ id: fromBinary(id), productId: fromBinary(doc.productId), videoId: fromBinary(doc._id), language, requestedAt, requestedBy: requestedBy === null ? null : fromBinary(requestedBy), state: stateOf(doc.generation) });
  }

  async put({ id, productId, videoId, language, requestedAt, requestedBy, state }: CaptionGeneration): Promise<boolean> {
    const video = videoOf(productId, videoId);
    const generation: CaptionGenerationDoc = { id: toBinary(id), language, requestedAt, requestedBy: requestedBy === null ? null : toBinary(requestedBy), ...endToDoc(state) };
    return video !== undefined && (await this.videos.updateOne(video, { $set: { generation } })).matchedCount === 1;
  }

  async end({ id, productId, videoId }: Pick<CaptionGeneration, 'id' | 'productId' | 'videoId'>, state: CaptionGenerationEnd): Promise<boolean> {
    const video = videoOf(productId, videoId);
    if (video === undefined) return false;
    const { status, captionsId, reason } = endToDoc(state);
    const update = { $set: { 'generation.status': status, 'generation.captionsId': captionsId, 'generation.reason': reason } };
    return (await this.videos.updateOne({ ...video, 'generation.id': toBinary(id), 'generation.status': 'WRITING' }, update)).matchedCount === 1;
  }

  async remove(productId: string, videoId: string): Promise<void> {
    const video = videoOf(productId, videoId);
    if (video !== undefined) await this.videos.updateOne(video, { $unset: { generation: 1 } });
  }
}

/** A video that is not being deleted; `undefined` when nothing could be one. */
function videoOf(productId: string, videoId: string): Record<string, unknown> | undefined {
  const [product, video] = [canonicalUuid(productId), canonicalUuid(videoId)];
  return product === undefined || video === undefined ? undefined : { _id: toBinary(video), productId: toBinary(product), removedAt: null };
}
