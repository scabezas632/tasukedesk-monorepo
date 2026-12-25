<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { Completer, CompleterList } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { createKeyedPagedList } from '../../utils/paged-list';
import type { KeyedPagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §9: who completed an article, or a learning path, or who passed its exam (`exam`), the last one first, for whoever publishes in its product. A contact is a page of Desk: only
 * somebody with a role there in the product is taken to it (`contacts`). Whoever the contacts no longer name still counts, and is not listed.
 */
const props = defineProps<{ kind: 'article' | 'path'; id: string; exam?: boolean; contacts?: boolean }>();
const { t, te, locale } = useI18n();
const api = useApi();
const PAGE = 20;
const ROUTES = { article: 'articles', path: 'learning-paths' } as const;
const words = computed(() => `dojo.completers.${props.exam ? 'exam' : props.kind}`);

const total = ref(0);
const list = shallowRef<KeyedPagedList<Completer>>();
watch(
  () => (props.exam ? `/api/knowledge/exams/${props.kind}/${encodeURIComponent(props.id)}/passes` : `/api/knowledge/${ROUTES[props.kind]}/${encodeURIComponent(props.id)}/completions`),
  (url) => {
    const mine: KeyedPagedList<Completer> = createKeyedPagedList<Completer>({
      api: async <T>(page: string): Promise<T> => {
        const read = await api<CompleterList>(page);
        if (list.value === mine) total.value = read.total;
        return read as T;
      },
      url,
      limit: PAGE,
      keyOf: ({ contactId }) => contactId,
    });
    list.value = mine;
    void mine.load();
  },
  { immediate: true },
);
const said = (error: unknown): string => t(problemMessageKey(problemCode(error), (key) => te(key)));
const about = ({ company, completedAt }: Completer): string => [company, formatDate(completedAt, locale.value)].filter(Boolean).join(', ');
</script>

<template>
  <section
    v-if="list"
    class="cfg-card completers"
    data-part="completers"
  >
    <h2>{{ t(`${words}.title`) }}</h2>
    <p
      v-if="list.state.status === 'loading'"
      class="cfg-muted"
      role="status"
    >
      {{ t('common.loading') }}
    </p>
    <UiNotice
      v-else-if="list.state.status === 'error'"
      tone="error"
      compact
    >
      {{ said(list.state.error) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="completers-retry"
          @click="list.load()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <template v-else>
      <p
        class="cfg-muted"
        data-part="completers-count"
      >
        {{ total === 0 ? t(`${words}.none`) : t(`${words}.count`, { count: total }, total) }}
      </p>
      <ul
        v-if="list.state.items.length > 0"
        class="completers__list"
      >
        <li
          v-for="person in list.state.items"
          :key="person.contactId"
          data-part="completer"
        >
          <NuxtLink
            v-if="contacts"
            class="completers__name completers__link"
            data-part="completer-name"
            :to="`/contacts/${person.contactId}`"
          >
            {{ person.name }}
          </NuxtLink>
          <span
            v-else
            class="completers__name"
            data-part="completer-name"
          >{{ person.name }}</span>
          <span class="completers__about">{{ about(person) }}</span>
        </li>
      </ul>
      <UiNotice
        v-if="list.state.loadMoreError !== undefined"
        tone="error"
        compact
      >
        {{ said(list.state.loadMoreError) }}
      </UiNotice>
      <div v-if="list.state.nextCursor !== null">
        <UiButton
          variant="secondary"
          :busy="list.state.loadingMore"
          data-part="completers-more"
          @click="list.loadMore()"
        >
          {{ t('dojo.completers.more') }}
        </UiButton>
      </div>
    </template>
  </section>
</template>

<style scoped>
.completers {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.completers h2,
.completers p {
  margin: 0;
}

.completers h2 {
  font-size: var(--text-md);
}

.completers__list {
  display: grid;
  gap: var(--space-2);
  max-height: 20rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.completers__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.completers__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
}

.completers__about {
  display: block;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}
</style>
