import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue';
import type { ArticleActions } from '../utils/articles';
import { ArticleVideoJob, articleVideoTitle, canRetryVideo, sendVideoVersion } from '../utils/article-videos';
import type { ArticleVideoState } from '../utils/article-videos';

/**
 * ADR-0170 §1: the video on its way to the article an agent is writing, one at a time. `arrived` is told once the article may show it. The converter and its library are loaded with the first
 * video chosen; leaving the page gives it up.
 */
export function useArticleVideo(productId: string, actions: Pick<ArticleActions, 'startVideo' | 'videoAddress' | 'completeVideo'>, arrived: (video: { readonly videoId: string; readonly title: string }) => void) {
  const state = shallowRef<ArticleVideoState>();
  const title = ref('');
  let job: ArticleVideoJob | undefined;

  async function run(): Promise<void> {
    const mine = job;
    const videoId = await mine?.run();
    if (videoId === undefined || mine !== job) return;
    job = undefined;
    state.value = undefined;
    arrived({ videoId, title: title.value });
  }
  function start(file: File): void {
    cancel();
    title.value = articleVideoTitle(file.name);
    const deps = {
      open: async (chosen: File) => (await import('../utils/article-video-converter')).openVideo(chosen),
      start: (video: Parameters<ArticleActions['startVideo']>[1]) => actions.startVideo(productId, video),
      address: (videoId: string, quality: Parameters<ArticleActions['videoAddress']>[2]) => actions.videoAddress(productId, videoId, quality),
      send: sendVideoVersion,
      complete: (videoId: string) => actions.completeVideo(productId, videoId),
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
    title,
    /** It is being converted or sent. */
    moving: computed(() => state.value !== undefined && state.value.step !== 'FAILED'),
    /** Or it failed and may still get there: leaving the page would lose what was converted. */
    pending: computed(() => state.value !== undefined && (state.value.step !== 'FAILED' || canRetryVideo(state.value))),
    start,
    retry: run,
    cancel,
  };
}
