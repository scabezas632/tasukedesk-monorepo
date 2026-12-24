<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue';
import type { ListPaging } from '../../utils/ticket-list-store';
import { problemCode } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * The foot of a queue that loads as the agent scrolls (ADR-0171): it asks for the next page before the last row is in sight, one page at a time. What scrolls is the window or, for a column of the board, the
 * element given as `scroller`. It looks again after every page and every refresh (a request made during one is dropped), since a short page can leave the end in sight and nothing would move to tell.
 * A page that could not be loaded stops it: it says why, and only «Reintentar» (or a refresh that works) goes on, so a failing API is never asked in a loop. `end` is what it says when nothing is left.
 */
const props = defineProps<{ list: ListPaging; scroller?: HTMLElement | null; end?: string }>();
const emit = defineEmits<{ 'load-more': [] }>();
const { t } = useI18n();

/** How far before the end the next page is asked for: a few rows, so it is usually there when the agent arrives. */
const AHEAD = 400;
const foot = useTemplateRef<HTMLElement>('foot');
const failed = computed(() => props.list.loadMoreError !== undefined);
const ready = computed(() => props.list.hasMore && !failed.value && !props.list.loadingMore && !props.list.refreshing);

let observer: IntersectionObserver | undefined;
/** A new observer answers at once whether the end is near, which is what makes it look again. */
function look(): void {
  observer?.disconnect();
  observer = undefined;
  if (!ready.value || foot.value === null) return;
  observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && emit('load-more'), { root: props.scroller ?? null, rootMargin: `0px 0px ${AHEAD}px 0px` });
  observer.observe(foot.value);
}
watch([ready, foot, () => props.scroller], look, { flush: 'post' });
onMounted(look);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div
    v-if="failed"
    class="queue-more"
  >
    <UiState
      kind="error"
      :code="problemCode(list.loadMoreError)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          :busy="list.loadingMore"
          @click="$emit('load-more')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
  </div>
  <!-- The line keeps its height with or without the words, so nothing moves under the agent when a page starts or ends. -->
  <div
    v-else-if="list.hasMore"
    ref="foot"
    class="queue-more"
    data-part="load-more"
  >
    <p
      class="queue-more__words"
      role="status"
    >
      {{ list.loadingMore ? t('common.loadingMore') : '' }}
    </p>
  </div>
  <p
    v-else-if="end !== undefined"
    class="queue-more queue-more__words"
    data-part="list-end"
  >
    {{ end }}
  </p>
</template>

<style scoped>
.queue-more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}

.queue-more__words {
  min-height: 1.5em;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  line-height: 1.5;
}
</style>
