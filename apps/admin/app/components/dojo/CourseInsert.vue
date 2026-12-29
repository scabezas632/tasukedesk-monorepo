<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { ArticleListItem } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { nameMatches } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * ADR-0170 §5: a place of a course where an article can go: its button and, open under it, the search of those that can join (`available`) by their title. Escape or the button closes it.
 */
const props = defineProps<{ open: boolean; label: string; name?: string | undefined; available: readonly ArticleListItem[] }>();
const emit = defineEmits<{ toggle: []; add: [article: ArticleListItem] }>();
const { t, n } = useI18n();
const panelId = useId();
const button = useTemplateRef<HTMLElement>('button');
const search = useTemplateRef<{ control: HTMLElement | null }>('search');
const SHOWN = 8;

const query = ref('');
const matches = computed(() => props.available.filter((article) => nameMatches(article.title, query.value)));
const candidates = computed(() => matches.value.slice(0, SHOWN));
const more = computed(() => matches.value.length - candidates.value.length);

watch(
  () => props.open,
  async (open) => {
    query.value = '';
    if (!open) return;
    await nextTick();
    search.value?.control?.focus();
  },
  { immediate: true },
);
function close(): void {
  if (!props.open) return;
  emit('toggle');
  button.value?.querySelector('button')?.focus();
}
</script>

<template>
  <div
    class="insert"
    @keydown.esc.prevent="close"
  >
    <span ref="button">
      <UiButton
        variant="quiet"
        class="insert__button"
        :aria-label="name"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="open ? panelId : undefined"
        data-part="course-insert"
        @click="emit('toggle')"
      >
        <UiIcon
          name="plus"
          :size="18"
        />
        {{ label }}
      </UiButton>
    </span>
    <div
      v-if="open"
      :id="panelId"
      class="insert__panel"
    >
      <!-- Enter looks for articles: it never saves the form this field is in. -->
      <UiInput
        ref="search"
        v-model="query"
        type="search"
        :label="t('dojo.course.search')"
        :hint="t('dojo.course.searchHint')"
        data-part="course-search"
        @keydown.enter.prevent
      />
      <p
        v-if="candidates.length === 0"
        class="cfg-muted"
        role="status"
      >
        {{ t('dojo.course.noCandidates') }}
      </p>
      <ul
        v-else
        class="insert__list"
        role="list"
        :aria-label="t('dojo.course.candidates')"
      >
        <li
          v-for="article in candidates"
          :key="article.id"
          class="insert__row"
          data-part="course-candidate"
        >
          <span class="insert__what">
            <span data-part="course-candidate-title">{{ article.title }}</span>
            <UiStateTag
              v-if="article.status !== 'PUBLISHED'"
              :state="ARTICLE_STATE_MARK[article.status]"
              :label="t(`dojo.articles.status.${article.status}`)"
            />
          </span>
          <UiButton
            variant="secondary"
            :aria-label="t('dojo.course.addOf', { title: article.title })"
            data-part="course-add"
            @click="emit('add', article)"
          >
            {{ t('dojo.course.add') }}
          </UiButton>
        </li>
      </ul>
      <p
        v-if="more > 0"
        class="cfg-muted"
        data-part="course-candidates-more"
      >
        {{ t('dojo.course.moreCandidates', { count: n(more) }, more) }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.insert {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  justify-items: start;
  padding-block-start: var(--space-1);
}

.insert__panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  justify-self: stretch;
  padding: var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.insert__panel p {
  margin: 0;
}

.insert__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.insert__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding-block: var(--space-1);
}

.insert__row + .insert__row {
  border-block-start: 1px solid var(--color-line);
}

.insert__what {
  display: flex;
  flex: 1 1 10rem;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
