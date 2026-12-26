import { computed, ref, shallowRef } from 'vue';
import type { Article, ArticleLanguage } from '@tasuke/sdk';
import { contentOfArticle } from '../utils/article-text';
import { sameTranslationForm, translationForm, translationOf } from '../utils/articles';
import type { ArticleFormErrors, ArticleRefusal, TranslationForm } from '../utils/articles';
import type { RichTextState } from '../utils/rich-text';

/**
 * ADR-0172 §4: what the editor holds of the other language of an article: what is typed, what is saved of it and the version it is written over, which only its own reads and saves move, so
 * that nobody writes over a text they never saw.
 */
export function useDojoArticleTranslation(article: Article | undefined, language: () => ArticleLanguage) {
  const written = (read: Article | undefined): TranslationForm => {
    const translation = translationOf(read, language());
    return translationForm(translation?.draft ?? translation?.published?.content);
  };
  const form = ref<TranslationForm>(written(article));
  const saved = ref<TranslationForm>(written(article));
  const version = ref(article?.version ?? 0);
  const dirty = computed(() => !sameTranslationForm(form.value, saved.value));
  const initialText = shallowRef(contentOfArticle(form.value.text));
  /** Which field is on screen: another one is made when its text comes from somewhere else than the keyboard. */
  const editorKey = ref(0);
  /** The visual editor writes a saved text its own way as it opens: that is no change of the agent. */
  let opening = true;
  const tooLong = ref(false);
  const errors = ref<ArticleFormErrors>({});
  const refusal = ref<ArticleRefusal>();
  const conflict = shallowRef<Article>();
  const movedOn = ref(false);
  const settled = ref(false);

  function forget(): void {
    errors.value = {};
    refusal.value = undefined;
    conflict.value = undefined;
    movedOn.value = false;
  }
  /** Puts a text in the field, saved or not. */
  function fill(next: TranslationForm): void {
    form.value = { ...next };
    initialText.value = contentOfArticle(next.text);
    opening = true;
    editorKey.value += 1;
  }
  /** Shows the translation as the API has it, in place of what was on screen. */
  function adopt(read: Article): void {
    forget();
    version.value = read.version;
    saved.value = written(read);
    fill(saved.value);
  }
  /** A read made for another reason: it takes the place of what is on screen only when nothing typed would be lost. */
  function follow(read: Article): void {
    if (dirty.value) return;
    if (sameTranslationForm(written(read), saved.value)) version.value = read.version;
    else adopt(read);
  }
  function onText(state: RichTextState): void {
    if (opening) {
      opening = false;
      if (form.value.text === saved.value.text) saved.value.text = state.markdown;
    }
    form.value.text = state.markdown;
    tooLong.value = state.over;
  }
  return { form, saved, version, dirty, initialText, editorKey, tooLong, errors, refusal, conflict, movedOn, settled, written, forget, fill, adopt, follow, onText };
}
