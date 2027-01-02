<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { BulletinAffectedContact, BulletinAffectedContactPage } from '@tasuke/sdk';
import { momentWords } from '../../utils/bulletins';
import { createKeyedPagedList } from '../../utils/paged-list';
import type { KeyedPagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import { contactName } from '../../utils/frozen-data';

/**
 * ADR-0173 §10: who said «Me pasa lo mismo», read each time it opens. The API names only the contacts known in a product where the caller is help desk, so each one has a page in Desk
 * to go to; the others are only counted. `total` is of those the caller may see, in every page.
 */
const props = defineProps<{ open: boolean; bulletinId: string; closed: boolean; now: number }>();
defineEmits<{ close: [] }>();
const { t, te, locale } = useI18n();
const api = useApi();
const PAGE = 20;

const counts = ref({ total: 0, others: 0 });
const list = shallowRef<KeyedPagedList<BulletinAffectedContact>>();
watch(
  () => (props.open ? props.bulletinId : undefined),
  (id) => {
    if (id === undefined) {
      list.value = undefined;
      return;
    }
    const mine: KeyedPagedList<BulletinAffectedContact> = createKeyedPagedList<BulletinAffectedContact>({
      api: async <T>(page: string): Promise<T> => {
        const read = await api<BulletinAffectedContactPage>(page);
        if (list.value === mine) counts.value = { total: read.total, others: read.others };
        return read as T;
      },
      url: `/api/bulletins/${encodeURIComponent(id)}/affected-contacts`,
      limit: PAGE,
      keyOf: ({ contactId }) => contactId,
    });
    list.value = mine;
    void mine.load();
  },
  { immediate: true },
);
const said = (error: unknown): string => t(problemMessageKey(problemCode(error), (key) => te(key)));
const about = ({ companyName, at }: BulletinAffectedContact): string => [companyName, momentWords(at, props.now, locale.value)].filter(Boolean).join(', ');
</script>

<template>
  <UiDialog
    :open="open"
    :title="t(`shirase.bulletins.affected.${closed ? 'titleClosed' : 'title'}`)"
    sheet
    @close="$emit('close')"
  >
    <div
      v-if="list"
      class="affected"
    >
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
            data-part="affected-retry"
            @click="list.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiNotice>
      <p
        v-else-if="counts.total === 0"
        class="cfg-muted"
      >
        {{ t('shirase.bulletins.affected.noneYours') }}
      </p>
      <template v-else>
        <ul class="affected__list">
          <li
            v-for="person in list.state.items"
            :key="person.contactId"
            data-part="affected-person"
          >
            <NuxtLink
              class="affected__name"
              :to="`/contacts/${person.contactId}`"
            >
              {{ contactName(person.displayName, person, t) }}
            </NuxtLink>
            <span class="affected__about">{{ about(person) }}</span>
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
            data-part="affected-more"
            @click="list.loadMore()"
          >
            {{ t('shirase.bulletins.affected.more') }}
          </UiButton>
        </div>
        <p
          v-if="counts.others > 0"
          class="cfg-muted affected__others"
          data-part="affected-others"
        >
          {{ t('shirase.bulletins.affected.others', { count: counts.others }, counts.others) }}
        </p>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.affected {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding-block: var(--space-4);
}

.affected p {
  margin: 0;
}

.affected__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* One line for each person where both fit; the company and the hour go under a long name. */
.affected__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-4);
  padding-block: var(--space-1);
}

.affected__list li + li {
  border-block-start: 1px solid var(--color-line);
}

.affected__name {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action-text);
  overflow-wrap: anywhere;
}

.affected__about {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.affected__others {
  font-size: var(--text-sm);
}
</style>
