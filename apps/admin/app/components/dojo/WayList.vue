<script setup lang="ts" generic="Item extends { readonly id: string; readonly title: string; readonly status: ArticleStatus }">
import { computed } from 'vue';
import type { ArticleStatus } from '@tasuke/sdk';
import { waysShown } from '../../utils/ways';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * ADR-0170 §5, §9, ADR-0177 §3: the courses or the paths of a product (`many`), for whoever publishes in it, each in its card (slot `card`). The archived ones wait in a disclosure at the
 * foot. The search is the page's, in the row of its title (`query`). Slot `empty`: what is said while there is none.
 */
const props = defineProps<{ items: readonly Item[]; many: 'courses' | 'paths' }>();
const query = defineModel<string>('query', { required: true });
const { t, n } = useI18n();
const groups = computed(() => waysShown(props.items, query.value));
</script>

<template>
  <div class="ways">
    <slot
      v-if="items.length === 0"
      name="empty"
    />
    <div
      v-else-if="groups.current.length === 0 && groups.archived.length === 0"
      class="ways__none"
    >
      <UiState
        kind="empty"
        compact
        :title="t(`dojo.${many}.noMatch`)"
      />
      <UiButton
        variant="secondary"
        :data-part="`${many}-clear`"
        @click="query = ''"
      >
        {{ t(`dojo.${many}.clear`) }}
      </UiButton>
    </div>
    <template v-else>
      <slot
        v-for="item in groups.current"
        :key="item.id"
        name="card"
        :item="item"
      />
      <details
        v-if="groups.archived.length > 0"
        class="ways__archived"
        :data-part="`${many}-archived`"
      >
        <summary>{{ t(`dojo.${many}.archived`) }} <span class="ways__count">{{ n(groups.archived.length) }}</span></summary>
        <div class="ways">
          <slot
            v-for="item in groups.archived"
            :key="item.id"
            name="card"
            :item="item"
          />
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.ways {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.ways__none {
  display: grid;
  gap: var(--space-2);
  justify-items: center;
}

.ways__archived summary {
  min-height: var(--tap);
  padding-block: var(--space-3);
  font-weight: 700;
  cursor: pointer;
}

.ways__archived[open] summary {
  margin-block-end: var(--space-2);
}

.ways__count {
  font-weight: 500;
  color: var(--color-ink-muted);
}
</style>
