import type { ArticleCaptions as ArticleCaptionsView, ArticleVideo, TemporaryAddress as TemporaryAddressView } from '@tasuke/contracts';
import type { WatchableVideo } from '../../application/article-videos.js';
import type { TemporaryAddress } from '../../application/ports/article-videos.js';
import type { ArticleCaptions } from '../../domain/article-captions.js';

export const addressView = ({ method, url, headers, expiresAt }: TemporaryAddress): TemporaryAddressView => ({ method, url, headers: { ...headers }, expiresAt: expiresAt.toISOString() });

export const videoView = ({ id, duration, versions }: WatchableVideo): ArticleVideo => ({
  id,
  duration,
  versions: versions.map(({ quality, width, height, size, address }) => ({ quality, width, height, size, address: addressView(address) })),
});

export const captionsView = ({ cues }: ArticleCaptions): ArticleCaptionsView => ({ cues: cues.map(({ start, end, text }) => ({ start, end, text })) });
