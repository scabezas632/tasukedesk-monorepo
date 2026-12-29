import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue';
import type { ShownArticleVideo } from '@tasuke/sdk';
import type { ArticleActions } from '../utils/articles';
import { ArticleVideoJob, canRetryVideo, sendVideoVersion } from '../utils/article-videos';
import type { ArticleVideoState } from '../utils/article-videos';

/**
 * ADR-0170 §1: the video on its way to the article an agent is writing, one at a time. `arrived` is told once the article may show it. The converter and its library are loaded with the first
 * video chosen; leaving the page gives it up.
 */
export function useArticleVideo(productId: string, actions: Pick<ArticleActions, 'startVideo' | 'videoAddress' | 'completeVideo' | 'uploadImage'>, arrived: (video: ShownArticleVideo) => void) {
  const state = shallowRef<ArticleVideoState>();
  const fileName = ref('');
  let job: ArticleVideoJob | undefined;

  async function run(): Promise<void> {
    const mine = job;
    const video = await mine?.run();
    if (video === undefined || mine !== job) return;
    job = undefined;
    state.value = undefined;
    arrived(video);
  }
  function start(file: File): void {
    cancel();
    fileName.value = file.name;
    const deps = {
      open: async (chosen: File) => (await import('../utils/article-video-converter')).openVideo(chosen),
      start: (video: Parameters<ArticleActions['startVideo']>[1]) => actions.startVideo(productId, video),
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
