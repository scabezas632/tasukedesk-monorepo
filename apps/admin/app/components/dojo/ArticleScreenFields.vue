<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage, ArticleScreen } from '@tasuke/sdk';
import { MAX_SCREEN_NAME, MAX_SCREEN_URL } from '../../utils/articles';
import UiInput from '../ui/UiInput.vue';

/** ADR-0189, «Hazlo ahora»: the screen of the product that an article explains, which the portal of the academy opens in another tab. `language`: the one it is written in, once the article has two. */
defineProps<{ language?: ArticleLanguage | undefined; errors: Readonly<Partial<Record<'name' | 'url', string | undefined>>> }>();
const screen = defineModel<ArticleScreen | null>({ required: true });
const { t } = useI18n();
const uid = useId();
const written = computed((): ArticleScreen => screen.value ?? { name: '', url: '' });
/** Both blank, there is none. */
function change(part: Partial<ArticleScreen>): void {
  const next = { ...written.value, ...part };
  screen.value = next.name === '' && next.url === '' ? null : next;
}
</script>

<template>
  <section
    class="screen"
    :aria-labelledby="`${uid}-title`"
    data-part="article-screen"
  >
    <h2 :id="`${uid}-title`">
      {{ language === undefined ? t('dojo.article.screen.title') : t('dojo.article.screen.titleIn', { language: t(`dojo.languages.name.${language}`) }) }}
    </h2>
    <p class="cfg-muted">
      {{ t('dojo.article.screen.hint') }}
    </p>
    <UiInput
      :model-value="written.name"
      :label="t('dojo.article.screen.name')"
      :hint="t('dojo.article.screen.nameHint')"
      :maxlength="MAX_SCREEN_NAME"
      :error="errors.name"
      data-part="article-screen-name"
      @update:model-value="change({ name: $event })"
    />
    <UiInput
      :model-value="written.url"
      type="url"
      :label="t('dojo.article.screen.url')"
      :hint="t('dojo.article.screen.urlHint')"
      :maxlength="MAX_SCREEN_URL"
      :error="errors.url"
      data-part="article-screen-url"
      @update:model-value="change({ url: $event })"
    />
  </section>
</template>

<style scoped>
.screen {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.screen h2 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.screen p {
  margin: calc(-1 * var(--space-2)) 0 0;
}
</style>
