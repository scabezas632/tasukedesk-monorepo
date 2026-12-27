<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import type { BulletinCompany } from '@tasuke/sdk';
import { useBulletinCompanies } from '../../composables/useBulletins';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { nameMatches } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0173 §2: the companies a bulletin is for: chips of the ones chosen, over the list of the organization by name, which is read when this opens. A long one is searched, and
 * shows only its first ones. `named` names the ones the bulletin already has while the list is not there.
 */
const props = defineProps<{ named: readonly BulletinCompany[] }>();
const chosen = defineModel<string[]>({ required: true });
const { t, te, locale } = useI18n();
const SEARCHED_FROM = 12;
const SHOWN = 50;

const list = useBulletinCompanies();
const companies = computed(() => [...(list.data.value ?? [])].sort((a, b) => a.name.localeCompare(b.name, locale.value)));
const picked = computed(() => chosen.value.flatMap((id) => [...companies.value, ...props.named].find((company) => company.id === id) ?? []));
const query = ref('');
const matches = computed(() => companies.value.filter((company) => nameMatches(company.name, query.value)));

const toggle = (id: string, on: boolean): void => {
  const others = chosen.value.filter((other) => other !== id);
  chosen.value = on ? [...others, id] : others;
};

const root = useTemplateRef<HTMLElement>('root');
/** The focus goes on to the cross of the chip that takes its place, or to the list. */
async function remove(id: string): Promise<void> {
  const at = picked.value.findIndex((company) => company.id === id);
  toggle(id, false);
  await nextTick();
  const crosses = root.value?.querySelectorAll<HTMLElement>('[data-part="company-remove"]') ?? [];
  (crosses[Math.min(at, crosses.length - 1)] ?? root.value?.querySelector<HTMLElement>('input'))?.focus();
}
</script>

<template>
  <div
    ref="root"
    class="companies"
  >
    <ul
      v-if="picked.length > 0"
      class="companies__chips"
    >
      <UiChip
        v-for="company in picked"
        :key="company.id"
        :remove-label="t('shirase.bulletins.editor.companies.remove', { name: company.name })"
        remove-part="company-remove"
        data-part="company-chip"
        @remove="remove(company.id)"
      >
        {{ company.name }}
      </UiChip>
    </ul>
    <UiNotice
      v-if="list.error.value && !list.data.value"
      tone="error"
    >
      {{ t(problemMessageKey(problemCode(list.error.value), (key) => te(key))) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="company-retry"
          @click="list.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <p
      v-else-if="!list.data.value"
      class="cfg-muted"
      role="status"
    >
      {{ t('config.loading') }}
    </p>
    <p
      v-else-if="companies.length === 0"
      class="cfg-muted"
    >
      {{ t('shirase.bulletins.editor.companies.none') }}
    </p>
    <template v-else>
      <UiInput
        v-if="companies.length > SEARCHED_FROM"
        v-model="query"
        type="search"
        data-part="company-search"
        :label="t('shirase.bulletins.editor.companies.search')"
      />
      <div
        class="companies__list"
        role="group"
        :aria-label="t('shirase.bulletins.editor.companies.list')"
        data-part="company-list"
      >
        <UiCheckbox
          v-for="company in matches.slice(0, SHOWN)"
          :key="company.id"
          :label="company.name"
          :model-value="chosen.includes(company.id)"
          @update:model-value="(on) => toggle(company.id, on)"
        />
        <p
          v-if="matches.length === 0"
          class="cfg-muted"
          role="status"
        >
          {{ t('shirase.bulletins.editor.companies.noMatch') }}
        </p>
      </div>
      <p
        v-if="matches.length > SHOWN"
        class="companies__note"
      >
        {{ t('shirase.bulletins.editor.companies.more', { count: matches.length - SHOWN }, matches.length - SHOWN) }}
      </p>
    </template>
    <p class="companies__note">
      {{ t('shirase.bulletins.editor.companies.withoutCompany') }}
    </p>
  </div>
</template>

<style scoped>
.companies {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.companies__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.companies__chips :deep(li) {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.companies__chips :deep(button) {
  min-width: var(--tap);
  min-height: var(--tap);
}

.companies__list {
  display: grid;
  grid-auto-rows: max-content; /* a long name keeps its lines in a full list */
  max-height: 14rem;
  padding: var(--space-1) var(--space-3);
  overflow-y: auto;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.companies__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
