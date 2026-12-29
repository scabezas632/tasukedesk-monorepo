import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue';
import type { ShownArticleVideo } from '@tasuke/sdk';
import type { ArticleActions } from '../utils/articles';
import { ArticleVideoJob, canRetryVideo, sendVideoVersion } from '../utils/article-videos';
import type { ArticleVideoState } from '../utils/article-videos';

/**
 * ADR-0170 §1: the video on its way to the article an agent is writing, one at a time. `arrived` is told once the article may show it. The converter and its library are loaded with the first
 * video chosen; leaving the page gives it up.
 */
export function useArticleVideo(productId: string, actions: Pick<ArticleActions, 'watchVideo' | 'startVideo' | 'videoAddress' | 'completeVideo' | 'uploadImage'>, arrived: (video: ShownArticleVideo, picture: ShownArticleVideo | undefined) => void) {
  const state = shallowRef<ArticleVideoState>();
  const fileName = ref('');
  let job: ArticleVideoJob | undefined;
  let joined: ShownArticleVideo | undefined;

  async function run(): Promise<void> {
    const mine = job;
    const video = await mine?.run();
    if (video === undefined || mine !== job) return;
    job = undefined;
    state.value = undefined;
    arrived(video, joined);
  }
  /** With a `picture`, the file is the sound of another language for that video (ADR-0179 §6), and what arrives is that video heard in it. */
  function start(file: File, picture?: ShownArticleVideo): void {
    cancel();
    joined = picture;
    fileName.value = file.name;
    const deps = {
      open: async (chosen: File) => {
        const { openSound, openVideo } = await import('../utils/article-video-converter');
        return picture === undefined ? openVideo(chosen) : openSound(chosen, () => actions.watchVideo(productId, picture.id));
      },
      start: (video: Parameters<ArticleActions['startVideo']>[1]) => actions.startVideo(productId, picture === undefined ? video : { ...video, pictureOf: picture.id }),
      address: (videoId: string, quality: Parameters<ArticleActions['videoAddress']>[2]) => actions.videoAddress(productId, videoId, quality),
      send: sendVideoVersion,
      complete: (videoId: string) => actions.completeVideo(productId, videoId),
      cover: (picture: File) => actions.uploadImage(productId, picture),
    };
    job = new ArticleVideoJob(file, deps, (said) => (state.value = said));
    void run();
  }
  /** Also what an agent does with one that failed: it leaves nothing behind. */
  function cancel(): void {
    job?.cancel();
    job = undefined;
    state.value = undefined;
  }
  onScopeDispose(cancel);

  return {
    state: readonly(state),
    /** What the file the agent chose is called: it stays here. */
    fileName: readonly(fileName),
    /** It is being converted or sent. */
    moving: computed(() => state.value !== undefined && state.value.step !== 'FAILED'),
    /** Or it failed and may still get there: leaving the page would lose what was converted. */
    pending: computed(() => state.value !== undefined && (state.value.step !== 'FAILED' || canRetryVideo(state.value))),
    start,
    retry: run,
    cancel,
  };
}
