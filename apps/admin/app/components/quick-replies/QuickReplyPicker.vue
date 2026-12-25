<script setup lang="ts">
import type { OfferedCannedResponse, OfferedCannedResponseList, RenderedCannedResponse } from '@tasuke/sdk';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useApi } from '../../composables/useApi';
import type { PickerOption } from '../../utils/composer-picker';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { offeredUrl, renderBody, renderUrl, teamsOf } from '../../utils/quick-reply-picker';
import type { PickerTeam, QuickReplyFilter, QuickReplyTarget } from '../../utils/quick-reply-picker';
import ComposerPicker from '../editor/ComposerPicker.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The quick replies a composer may insert (ADR-0080 §6): searched by title, shortcut and text, narrowed by scope and by one of the agent's teams, in the order the API gives (the
 * ticket's topic first). Each result says where it comes from (its scope and, for a team's, the team) and how many files it carries. Choosing one asks the API for its text with the
 * fields resolved and its files copied (§5, §7) and hands that to the composer, which puts it in the draft: nothing is sent.
 *
 * Opened from its button it has its own search field. Opened by `/` and a shortcut typed in the text (`query` set), the text field keeps the focus: the composer passes its keys to
 * `onKey()` and points at the active option with the id `highlight` gives.
 */
const props = defineProps<{ target: QuickReplyTarget; query?: string; listId?: string }>();
const emit = defineEmits<{ insert: [rendered: RenderedCannedResponse]; close: []; highlight: [optionId: string | undefined] }>();
const { t, te } = useI18n();
const api = useApi();
const picker = useTemplateRef<{ onKey: (event: KeyboardEvent) => boolean }>('picker');

const search = ref('');
const scope = ref<QuickReplyFilter['scope']>('');
const teamId = ref('');
const items = ref<OfferedCannedResponse[]>([]);
const teams = ref<PickerTeam[]>([]);
const loading = ref(true);
const rendering = ref(false);
const error = ref<string>();

const filter = computed<QuickReplyFilter>(() => ({ query: props.query ?? search.value, scope: scope.value, teamId: teamId.value }));
const scopeOptions = computed(() => (['PERSONAL', 'TEAM', 'PRODUCT'] as const).map((value) => ({ value, label: t(`tickets.quickReplies.scopes.${value}`) })));
const teamOptions = computed(() => teams.value.map((team) => ({ value: team.id, label: team.name })));

let request = 0;
async function load(): Promise<void> {
  const mine = (request += 1);
  loading.value = true;
  try {
    const list = await api<OfferedCannedResponseList>(offeredUrl(props.target, filter.value));
    if (mine !== request) return; // an answer to an older search
    items.value = list.items;
    teams.value = teamsOf(teams.value, list.items);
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

async function choose(id: string): Promise<void> {
  if (rendering.value) return;
  rendering.value = true;
  error.value = undefined;
  try {
    emit('insert', await api<RenderedCannedResponse>(renderUrl(id), { method: 'POST', body: renderBody(props.target) }));
  } catch (failure) {
    error.value = problemCode(failure);
  } finally {
    rendering.value = false;
  }
}
defineExpose({ onKey: (event: KeyboardEvent): boolean => picker.value?.onKey(event) ?? false });

const origin = (item: OfferedCannedResponse): string =>
  item.scope === 'TEAM' ? t('tickets.quickReplies.origin.TEAM', { team: item.teamName ?? '' }) : t(`tickets.quickReplies.origin.${item.scope}`);
const options = computed(() =>
  items.value.map((item): PickerOption => ({
    id: item.id,
    title: item.title,
    ...(item.shortcut === null ? {} : { code: `/${item.shortcut}` }),
    facts: [origin(item), ...(item.attachmentCount > 0 ? [t('tickets.quickReplies.files', item.attachmentCount)] : []), ...(item.matchesTicketTopic ? [t('tickets.quickReplies.topic')] : [])],
  })),
);
const status = computed(() => {
  if (rendering.value) return t('tickets.quickReplies.inserting');
  if (loading.value) return t('tickets.quickReplies.loading');
  return items.value.length === 0 ? t('tickets.quickReplies.empty') : undefined;
});
const message = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
</script>

<template>
  <ComposerPicker
    ref="picker"
    name="quick-reply"
    :search="query === undefined ? search : undefined"
    :label="t('tickets.quickReplies.label')"
    :search-label="t('tickets.quickReplies.search')"
    :results-label="t('tickets.quickReplies.results')"
    :keys="t('tickets.quickReplies.keys')"
    :options="options"
    :status="status"
    :error="error === undefined ? undefined : message(error)"
    :busy="loading || rendering"
    :list-id="listId"
    @update:search="search = $event ?? ''"
    @choose="choose"
    @close="emit('close')"
    @highlight="emit('highlight', $event)"
  >
    <template #filters>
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
    </template>
  </ComposerPicker>
</template>
