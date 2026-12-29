import { onScopeDispose, shallowRef, watch } from 'vue';
import type { ShallowRef } from 'vue';
import type { ArticleLanguage, CaptionGeneration } from '@tasuke/sdk';
import type { ArticleActions, ArticleOutcome } from '../utils/articles';
import { startPolling } from './usePolling';

const LOOK_AGAIN_MS = 10_000;

/**
 * ADR-0179 §7: the subtitles that a service writes for a video in the language that is spoken in it, which take minutes: they are looked at while the page is open, and go on without it.
 * `heard`: the video that is listened to; `undefined` when there is none to write from, or nobody to write. A look that fails says nothing: the next one will.
 */
export function useCaptionGeneration(
  { productId, heard, language }: { readonly productId: string; readonly heard: () => string | undefined; readonly language: () => ArticleLanguage },
  actions: Pick<ArticleActions, 'captionGeneration' | 'generateCaptions' | 'discardCaptionGeneration'>,
): { readonly generation: Readonly<ShallowRef<CaptionGeneration | undefined>>; readonly generate: () => Promise<ArticleOutcome<object> | undefined>; readonly discard: () => Promise<ArticleOutcome<object> | undefined> } {
  const generation = shallowRef<CaptionGeneration>();
  let stop: (() => void) | undefined;
  /** What is asked last is what counts: a look that was on its way says what was true before. */
  let turn = 0;

  function take(found: CaptionGeneration | null): void {
    generation.value = found?.language === language() ? found : undefined;
    if (generation.value?.status === 'WRITING') stop ??= startPolling(() => void look(), LOOK_AGAIN_MS);
    else halt();
  }
  function halt(): void {
    stop?.();
    stop = undefined;
  }
  async function look(): Promise<void> {
    const [mine, videoId] = [++turn, heard()];
    if (videoId === undefined) return;
    try {
      const found = await actions.captionGeneration(productId, videoId);
      if (mine === turn) take(found);
    } catch {
      // the next look
    }
  }
  async function ask<T extends object>(change: (videoId: string) => Promise<ArticleOutcome<T>>, found: (outcome: T) => CaptionGeneration | null): Promise<ArticleOutcome<T> | undefined> {
    const [mine, videoId] = [++turn, heard()];
    if (videoId === undefined) return undefined;
    const outcome = await change(videoId);
    if (outcome.ok && mine === turn) take(found(outcome));
    return outcome;
  }

  watch(
    [heard, language],
    () => {
      take(null);
      void look();
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    turn += 1;
    halt();
  });

  return {
    generation,
    generate: () => ask((videoId) => actions.generateCaptions(productId, videoId, language()), ({ status, language: spoken, captions, reason }) => ({ status, language: spoken, captions, reason })),
    discard: () => ask((videoId) => actions.discardCaptionGeneration(productId, videoId), () => null),
  };
}
