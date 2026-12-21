<script setup lang="ts" generic="F = Filters">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { FilterField } from '../../composables/useFilterFields';
import type { OrderOption } from '../../utils/column-order';
import type { Filters } from '../../utils/ticket-query';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import ChoiceList from './ChoiceList.vue';
import FilterEditor from './FilterEditor.vue';

/**
 * ADR-0159 §5: every filter in one place, where the line has no room for them: a dialog, which on a phone is a sheet from the bottom. A row per filter with its value; pressing it shows its choices in the
 * place of the rows, with the way back. A filter with nothing to choose goes off from its own row. Each change applies at once, so «Ver tickets» (`show` says it for another list) only closes. With `order`, the order of the
 * list is the first row (a phone, whose head has no room for it).
 */
const props = withDefaults(defineProps<{ open: boolean; fields: readonly FilterField<F>[]; clearable: boolean; order?: { readonly sort: string; readonly options: readonly OrderOption[] } | undefined; show?: string | undefined }>(), { order: undefined, show: undefined });
const emit = defineEmits<{ change: [filters: F]; clear: [field: FilterField<F>]; 'clear-all': []; 'update:sort': [sort: string]; close: [] }>();
const { t } = useI18n();

const SORT = 'sort';
const rows = computed(() => [
  ...(props.order === undefined ? [] : [{ id: SORT, label: t('inbox.filters.sort'), said: props.order.options.find((option) => option.value === props.order?.sort)?.label ?? '', on: false, fixed: false }]),
  ...props.fields.map((field) => ({
    id: field.id,
    label: field.label,
    said: field.said.length > 0 ? field.said.join(', ') : t(field.value.kind === 'days' ? 'inbox.filters.anyDate' : 'inbox.filters.any'),
    on: field.said.length > 0,
    fixed: field.value.kind === 'fixed',
  })),
]);

/** The row whose choices show, if any. */
const shown = ref<string>();
const field = computed(() => props.fields.find((one) => one.id === shown.value));
const inside = computed(() => (shown.value === SORT && props.order !== undefined) || field.value !== undefined);
const title = computed(() => (!inside.value ? t('inbox.filters.toggle') : shown.value === SORT ? t('inbox.filters.sort') : (field.value?.name ?? '')));
watch(
  () => props.open,
  () => (shown.value = undefined),
);

const body = useTemplateRef<HTMLElement>('body');
const showButton = useTemplateRef<{ $el: HTMLElement }>('showButton');
const focusBack = (): void => body.value?.querySelector<HTMLElement>('[data-part="sheet-back"]')?.focus();
async function choose(id: string): Promise<void> {
  const one = props.fields.find((candidate) => candidate.id === id);
  if (one?.value.kind === 'fixed') {
    showButton.value?.$el.focus(); // the row goes with its filter
    return emit('clear', one);
  }
  shown.value = id;
  await nextTick();
  focusBack();
}
async function back(): Promise<void> {
  const from = shown.value;
  shown.value = undefined;
  await nextTick();
  body.value?.querySelector<HTMLElement>(`[data-row="${from ?? ''}"] button`)?.focus();
}
/** Each of these buttons goes with what it takes off, so the focus moves first. */
function takeOff(one: FilterField<F>): void {
  focusBack();
  emit('clear', one);
}
function takeAllOff(): void {
  showButton.value?.$el.focus();
  emit('clear-all');
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="title"
    sheet
    @close="emit('close')"
  >
    <div
      v-if="open"
      ref="body"
      class="sheet"
    >
      <template v-if="inside">
        <UiButton
          class="sheet__back"
          variant="quiet"
          data-part="sheet-back"
          @click="back()"
        >
          <UiIcon
            name="chevron-left"
            :size="16"
          />
          {{ t('inbox.filters.back') }}
        </UiButton>
        <ChoiceList
          v-if="field === undefined && order !== undefined"
          single
          hide-label
          :label="t('inbox.filters.sort')"
          :choices="order.options"
          :chosen="[order.sort]"
          @update:chosen="$event[0] !== undefined && emit('update:sort', $event[0])"
        />
        <template v-else-if="field !== undefined">
          <FilterEditor
            hide-name
            :field="field"
            @change="emit('change', $event)"
            @done="field.value.kind === 'days' && back()"
          />
          <UiButton
            v-if="field.said.length > 0 && field.value.kind !== 'days'"
            class="sheet__off"
            variant="link"
            data-part="sheet-off"
            @click="takeOff(field)"
          >
            {{ t('common.clearSelection') }}
          </UiButton>
        </template>
      </template>
      <ul
        v-else
        class="sheet__rows"
      >
        <li
          v-for="row in rows"
          :key="row.id"
          :data-row="row.id"
        >
          <button
            type="button"
            class="sheet__row"
            :aria-label="row.fixed ? t('inbox.filters.remove', { filter: t('common.selectedOne', { label: row.label, value: row.said }) }) : undefined"
            @click="choose(row.id)"
          >
            <span class="sheet__label">{{ row.label }}</span>
            <span
              class="sheet__said"
              :class="{ 'sheet__said--on': row.on }"
            >{{ row.said }}</span>
            <UiIcon
              class="sheet__mark"
              :name="row.fixed ? 'x' : 'chevron-right'"
              :size="16"
            />
          </button>
        </li>
      </ul>
    </div>
    <template #footer>
      <UiButton
        v-if="clearable"
        variant="quiet"
        data-part="sheet-clear"
        @click="takeAllOff()"
      >
        {{ t('inbox.filters.clearShort') }}
      </UiButton>
      <UiButton
        ref="showButton"
        class="sheet__show"
        data-part="sheet-show"
        @click="emit('close')"
      >
        {{ show ?? t('inbox.filters.show') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.sheet {
  min-width: 0;
}

.sheet__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sheet__row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: 3rem;
  padding: 0;
  font: inherit;
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--color-line);
  cursor: pointer;
}

.sheet__label {
  flex: none;
}

.sheet__said {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-align: end;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

.sheet__said--on {
  font-weight: 700;
  color: var(--color-action-text);
}

.sheet__mark {
  color: var(--color-ink-muted);
}

.sheet__back {
  margin-inline-start: calc(-1 * var(--space-2));
  padding-inline: var(--space-2);
}

.sheet__off {
  margin-inline-start: var(--space-4);
}

.sheet__show {
  flex: 1 1 auto;
}
</style>
