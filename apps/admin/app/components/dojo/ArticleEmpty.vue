<script setup lang="ts">
import { computed, useId } from 'vue';
import type { UncoveredTopic } from '../../utils/article-indicators';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';

/**
 * A product without articles. Where there are tickets to go by, beside the sentence, the topics the customers ask about most, each with the way to write its article; otherwise who writes is
 * offered the first one.
 */
const props = defineProps<{ productName: string; writes: boolean; phone: boolean; gaps: readonly UncoveredTopic[] }>();
const { t } = useI18n();
const headingId = useId();
const MAX_ASKED = 5;

const asked = computed(() => (props.writes ? props.gaps.slice(0, MAX_ASKED) : []));
const description = computed(() => {
  if (asked.value.length > 0) return t(props.phone ? 'dojo.articles.empty.askedPhone' : 'dojo.articles.empty.asked');
  return t(props.writes ? 'dojo.articles.empty.write' : 'dojo.articles.empty.text', { product: props.productName });
});
const tickets = ({ count, capped }: UncoveredTopic): string => (capped ? t('dojo.indicators.topics.capped', { count }) : t('dojo.indicators.topics.tickets', { count }, count));
</script>

<template>
  <div
    class="empty"
    :class="{ 'empty--asked': asked.length > 0 }"
  >
    <UiState
      kind="empty"
      :pose="writes ? 'at-work' : undefined"
      :moment="writes ? 'firstUse' : undefined"
      :title="t('dojo.articles.empty.title')"
      :description="description"
    >
      <template
        v-if="writes && asked.length === 0"
        #actions
      >
        <NuxtLink
          class="empty__write"
          to="/dojo/articles/new"
        >
          <UiIcon
            name="plus"
            :size="18"
          />
          {{ t('dojo.articles.writeFirst') }}
        </NuxtLink>
      </template>
    </UiState>
    <section
      v-if="asked.length > 0"
      class="empty__asked"
      :aria-labelledby="headingId"
    >
      <div class="empty__head">
        <h2 :id="headingId">
          {{ t('dojo.articles.asked.title') }}
        </h2>
        <p>{{ t('dojo.articles.asked.text') }}</p>
      </div>
      <ul>
        <li
          v-for="topic in asked"
          :key="topic.id"
          data-part="asked-topic"
        >
          <span class="empty__topic">
            <span
              class="cfg-strong"
              data-part="asked-name"
            >{{ topic.path.join(t('common.pathSeparator')) }}</span>
            <span
              class="empty__count"
              data-part="asked-count"
            >{{ tickets(topic) }}</span>
          </span>
          <NuxtLink
            class="empty__write"
            :to="`/dojo/articles/new?topic=${encodeURIComponent(topic.id)}`"
          >
            <UiIcon
              name="plus"
              :size="18"
            />
            {{ t('dojo.articles.asked.write') }}
          </NuxtLink>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.empty {
  display: grid;
  gap: var(--space-5);
}

@media (min-width: 64rem) {
  .empty--asked {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.empty__asked {
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.empty__head {
  padding: var(--space-4);
}

.empty__head h2 {
  margin: 0;
  font-size: var(--text-md);
}

.empty__head p,
.empty__count {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.empty ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.empty li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--color-line);
}

.empty__topic {
  display: grid;
  min-width: 0;
  overflow-wrap: anywhere;
}

.empty__write {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
}
</style>
