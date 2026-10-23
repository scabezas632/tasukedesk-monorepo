<script setup lang="ts">
import type { OfferedCannedResponse, OfferedCannedResponseList, RenderedCannedResponse } from '@tasuke/sdk';
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import { useApi } from '../../composables/useApi';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { offeredUrl, renderBody, renderUrl, teamsOf } from '../../utils/quick-reply-picker';
import type { PickerTeam, QuickReplyFilter, QuickReplyTarget } from '../../utils/quick-reply-picker';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The quick replies a composer may insert (ADR-0080 §6): searched by title, shortcut and text, narrowed by scope and by one of the agent's teams, in the order the API gives (the
 * ticket's topic first). Each result says where it comes from (its scope and, for a team's, the team) and how many files it carries. Choosing one asks the API for its text with the
 * fields resolved and its files copied (§5, §7) and hands that to the composer, which puts it in the draft: nothing is sent.
 *
 * Opened from its button it has its own search field, a combobox over the list. Opened by `/` and a shortcut typed in the text (`query` set), the text field keeps the focus: the
 * composer passes its keys to `onKey()` and points at the active option with the id `highlight` gives.
 */
const props = defineProps<{ target: QuickReplyTarget; query?: string; listId?: string }>();
const emit = defineEmits<{ insert: [rendered: RenderedCannedResponse]; close: []; highlight: [optionId: string | undefined] }>();
const { t, te } = useI18n();
const api = useApi();

const generated = useId();
const listId = computed(() => props.listId ?? `${generated}-list`);
const optionId = (index: number): string => `${listId.value}-${index}`;
const searchField = useTemplateRef<HTMLInputElement>('search');

const search = ref('');
const scope = ref<QuickReplyFilter['scope']>('');
const teamId = ref('');
const items = ref<OfferedCannedResponse[]>([]);
const teams = ref<PickerTeam[]>([]);
const active = ref(0);
const loading = ref(true);
const rendering = ref(false);
const error = ref<string>();

const filter = computed<QuickReplyFilter>(() => ({ query: props.query ?? search.value, scope: scope.value, teamId: teamId.value }));
const scopeOptions = computed(() => (['PERSONAL', 'TEAM', 'PRODUCT'] as const).map((value) => ({ value, label: t(`tickets.quickReplies.scopes.${value}`) })));
const teamOptions = computed(() => teams.value.map((team) => ({ value: team.id, label: team.name })));
const activeId = computed(() => (items.value.length === 0 ? undefined : optionId(active.value)));
watch(activeId, (id) => emit('highlight', id), { immediate: true });

let request = 0;
async function load(): Promise<void> {
  const mine = (request += 1);
  loading.value = true;
  try {
    const list = await api<OfferedCannedResponseList>(offeredUrl(props.target, filter.value));
    if (mine !== request) return; // an answer to an older search
    items.value = list.items;
    teams.value = teamsOf(teams.value, list.items);
    active.value = 0;
    error.value = undefined;
  } catch (failure) {
    if (mine !== request) return;
    items.value = [];
    error.value = problemCode(failure);
  } finally {
    if (mine === request) loading.value = false;
  }
}
watch([filter, () => props.target], () => void load(), { immediate: true, deep: true });

async function choose(item: OfferedCannedResponse | undefined): Promise<void> {
  if (item === undefined || rendering.value) return;
  rendering.value = true;
  error.value = undefined;
  try {
    emit('insert', await api<RenderedCannedResponse>(renderUrl(item.id), { method: 'POST', body: renderBody(props.target) }));
  } catch (failure) {
    error.value = problemCode(failure);
  } finally {
    rendering.value = false;
  }
}

function scrollToActive(): void {
  void nextTick(() => document.getElementById(optionId(active.value))?.scrollIntoView?.({ block: 'nearest' }));
}

/** The keys of the picker: the arrows move through the list, Enter inserts the active reply, Escape closes it. `true` when the key was the picker's (the composer then ignores it). */
function onKey(event: KeyboardEvent): boolean {
  const count = items.value.length;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation(); // a dialog around the composer must not close with it
    emit('close');
    return true;
  }
  if (count === 0) return false; // nothing to choose: Enter stays a line break
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
    scrollToActive();
    return true;
  }
  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault();
    void choose(items.value[active.value]);
    return true;
  }
  return false;
}

/** Its own search field sits in the composer's form: Enter there inserts a reply or does nothing, never submits the reply or the note. */
function onSearchKey(event: KeyboardEvent): void {
  if (!onKey(event) && event.key === 'Enter') event.preventDefault();
}

onMounted(() => searchField.value?.focus());
defineExpose({ onKey });

const origin = (item: OfferedCannedResponse): string =>
  item.scope === 'TEAM' ? t('tickets.quickReplies.origin.TEAM', { team: item.teamName ?? '' }) : t(`tickets.quickReplies.origin.${item.scope}`);
const message = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
</script>

<template>
  <div
    class="qr-picker"
    data-part="quick-reply-picker"
    role="group"
    :aria-label="t('tickets.quickReplies.label')"
  >
    <div class="qr-picker__filters">
      <input
        v-if="query === undefined"
        ref="search"
        v-model="search"
        class="qr-picker__search"
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        maxlength="200"
        :aria-label="t('tickets.quickReplies.search')"
        :placeholder="t('tickets.quickReplies.search')"
        :aria-controls="listId"
        :aria-activedescendant="activeId"
        @keydown="onSearchKey"
      >
      <UiSelect
        v-model="scope"
        data-part="scope-filter"
        compact
        :label="t('tickets.quickReplies.scope')"
        :placeholder="t('tickets.quickReplies.scopeAll')"
        :options="scopeOptions"
      />
      <UiSelect
        v-if="teamOptions.length > 0"
        v-model="teamId"
        data-part="team-filter"
        compact
        :label="t('tickets.quickReplies.team')"
        :placeholder="t('tickets.quickReplies.teamAll')"
        :options="teamOptions"
      />
    </div>
    <p
      v-if="error"
      class="qr-picker__error"
      role="alert"
    >
      {{ message(error) }}
    </p>
    <p
      v-else-if="loading || rendering || items.length === 0"
      class="qr-picker__status"
      role="status"
      data-part="picker-status"
    >
      {{ rendering ? t('tickets.quickReplies.inserting') : loading ? t('tickets.quickReplies.loading') : t('tickets.quickReplies.empty') }}
    </p>
    <ul
      :id="listId"
      class="qr-picker__list"
      role="listbox"
      :aria-label="t('tickets.quickReplies.results')"
      :aria-busy="loading || rendering ? 'true' : undefined"
    >
      <li
        v-for="(item, index) in items"
        :id="optionId(index)"
        :key="item.id"
        class="qr-picker__option"
        role="option"
        :aria-selected="index === active ? 'true' : 'false'"
        data-part="quick-reply-option"
        @mousedown.prevent
        @mousemove="active = index"
        @click="choose(item)"
      >
        <span class="qr-picker__head">
          <span
            class="qr-picker__title"
            data-part="title"
          >{{ item.title }}</span>
          <span
            v-if="item.shortcut"
            class="qr-picker__shortcut"
          >/{{ item.shortcut }}</span>
        </span>
        <span class="qr-picker__meta">
          <span>{{ origin(item) }}</span>
          <span v-if="item.attachmentCount > 0">{{ t('tickets.quickReplies.files', item.attachmentCount) }}</span>
          <span v-if="item.matchesTicketTopic">{{ t('tickets.quickReplies.topic') }}</span>
        </span>
      </li>
    </ul>
    <p class="qr-picker__keys">
      {{ t('tickets.quickReplies.keys') }}
    </p>
  </div>
</template>

<style scoped>
.qr-picker {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-surface);
  color: var(--color-ink);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.qr-picker__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-2);
}

.qr-picker__search {
  flex: 1 1 14rem;
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.qr-picker__list {
  display: grid;
  max-height: 16rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.qr-picker__option {
  display: grid;
  gap: 2px;
  padding: var(--space-2);
  cursor: pointer;
  border-radius: var(--radius-sm);
}

.qr-picker__option[aria-selected='true'] {
  background: var(--color-surface-sunken);
  outline: 2px solid var(--color-line-strong);
  outline-offset: -2px;
}

.qr-picker__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.qr-picker__title {
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
  font-weight: 600;
}

.qr-picker__shortcut,
.qr-picker__meta,
.qr-picker__keys,
.qr-picker__status {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.qr-picker__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
}

.qr-picker__error {
  font-size: var(--text-xs);
  font-weight: 700;
}
</style>
