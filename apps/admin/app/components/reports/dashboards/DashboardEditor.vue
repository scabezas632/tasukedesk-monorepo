<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult, ReportDashboard } from '@tasuke/sdk';
import { addDays } from '../../../utils/calendar';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { cardProblem, daysOf, draftOf, MAX_DASHBOARD_CARDS, MAX_DAYS, MAX_REPORT_NAME, newCard, newDraft, requestOf, sameDraft } from '../../../utils/report-draft';
import type { DashboardDraft, DashboardRole, DraftCard, DraftSources } from '../../../utils/report-draft';
import { summaryText } from '../../../utils/report-results';
import { defaultReportRange } from '../../../utils/satisfaction-report';
import { pushToast } from '../../../utils/toasts';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiSelect from '../../ui/UiSelect.vue';
import DashboardCardForm from './DashboardCardForm.vue';

/**
 * A report dashboard while it is written (ADR-0192 §1, §4), new or `stored`: its name, whom it is for, the days it opens with and its cards in order, one of them open at a time. It is sent whole, at
 * the version that was read: when somebody else saved first nothing typed is lost, and whoever writes chooses which version stays. Nobody shares one with a role above their own.
 */
const props = defineProps<{ productId: string; stored?: ReportDashboard | undefined; administers: boolean; sources: DraftSources }>();
const emit = defineEmits<{ saved: [id: string]; dirty: [dirty: boolean]; cancel: [] }>();
const { t, te, locale } = useI18n();
const api = useApi();
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.dashboards.editor.${key}`, params);
const base = computed(() => `/api/products/${props.productId}/report-dashboards`);

const start = ref<DashboardDraft>(props.stored === undefined ? newDraft() : draftOf(props.stored));
const draft = ref<DashboardDraft>(start.value);
const version = ref(props.stored?.version);
const dirty = computed(() => !sameDraft(draft.value, start.value));
watch(dirty, (now) => emit('dirty', now), { flush: 'sync' });
const set = (change: Partial<DashboardDraft>): void => void (draft.value = { ...draft.value, ...change });

const roles = computed(() => (['VIEWER', 'AGENT', 'SUPERVISOR', ...(props.administers ? (['PRODUCT_ADMIN'] as const) : [])] as const).map((value) => ({ value, label: say(`roles.${value}`) })));
const days = computed(() => daysOf(draft.value.periodDays));
/** Somebody who sees the dashboard would not see a card with the figures of each agent. */
const hidesAgents = computed(() => draft.value.minimumRole === 'VIEWER' || draft.value.minimumRole === 'AGENT');

const open = ref<string>();
const nameOf = (card: DraftCard): string => (card.title.trim() === '' ? say('untitled') : card.title);
const summaryOf = ({ measure, hours, groupings }: DraftCard): string => {
  const named = groupings.map((grouping) => {
    const label = grouping.by === 'CUSTOM_FIELD' ? props.sources.fields.find(({ id }) => id === grouping.fieldId)?.label : undefined;
    return label === undefined ? grouping : { ...grouping, name: label };
  });
  return summaryText({ measure, hours, groupings: named }, { t, locale: locale.value });
};
const setCards = (cards: readonly DraftCard[]): void => set({ cards });
let added = 0;
function add(): void {
  const card = newCard(`new-${++added}`);
  setCards([...draft.value.cards, card]);
  open.value = card.key;
}
const change = (card: DraftCard): void => setCards(draft.value.cards.map((one) => (one.key === card.key ? card : one)));

const list = useTemplateRef<HTMLElement>('list');
const news = ref('');
/** The card goes one place up or down, and the focus with it: on the same button, or on the other one at an end of the list. */
async function move(at: number, by: 1 | -1): Promise<void> {
  const cards = [...draft.value.cards];
  const [card] = cards.splice(at, 1);
  if (card === undefined) return;
  cards.splice(at + by, 0, card);
  setCards(cards);
  news.value = say('moved', { name: nameOf(card), place: at + by + 1, count: cards.length });
  await nextTick();
  const row = list.value?.children[at + by];
  const buttons = [`[data-part="card-${by === 1 ? 'down' : 'up'}"]`, `[data-part="card-${by === 1 ? 'up' : 'down'}"]`].map((selector) => row?.querySelector<HTMLButtonElement>(selector));
  buttons.find((button) => button?.disabled === false)?.focus();
}
const addButton = useTemplateRef<HTMLElement>('adding');
async function drop(card: DraftCard): Promise<void> {
  setCards(draft.value.cards.filter(({ key }) => key !== card.key));
  await nextTick();
  addButton.value?.querySelector('button')?.focus();
}

const preview = (card: ReportCardDefinition): Promise<ReportCardResult> => {
  const to = defaultReportRange(new Date()).end;
  return api<ReportCardResult>(`${base.value}/preview`, { method: 'POST', body: { from: addDays(to, 1 - (days.value ?? 1)), to, card } });
};

const marked = ref(false);
const busy = ref(false);
const error = ref('');
/** What the API has now, when it is not what was read here. */
const theirs = ref<ReportDashboard>();
const missing = computed(() => draft.value.name.trim() === '' || days.value === undefined || draft.value.cards.some((card) => cardProblem(card) !== undefined));
async function save(): Promise<void> {
  if (busy.value) return;
  marked.value = true;
  error.value = '';
  if (missing.value) {
    open.value = draft.value.cards.find((card) => cardProblem(card) !== undefined)?.key ?? open.value;
    return;
  }
  busy.value = true;
  try {
    const body = requestOf(draft.value);
    const id = props.stored?.id;
    const answer = id === undefined ? await api<{ id: string }>(base.value, { method: 'POST', body }) : (await api(`${base.value}/${id}`, { method: 'PUT', body: { ...body, expectedVersion: version.value } }), { id });
    start.value = draft.value;
    pushToast({ kind: 'success', message: say(id === undefined ? 'created' : 'saved') });
    emit('saved', answer.id);
  } catch (failure) {
    await refused(problemCode(failure));
  } finally {
    busy.value = false;
  }
}
async function refused(code: string): Promise<void> {
  if (code !== 'CONCURRENT_MODIFICATION' || props.stored === undefined) {
    error.value = code;
    return;
  }
  try {
    const latest = await api<ReportDashboard>(`${base.value}/${props.stored.id}`);
    theirs.value = latest;
    version.value = latest.version;
  } catch (failure) {
    error.value = problemCode(failure);
  }
}
function takeTheirs(): void {
  if (theirs.value === undefined) return;
  start.value = draftOf(theirs.value);
  draft.value = start.value;
  open.value = undefined;
  marked.value = false;
  theirs.value = undefined;
}
</script>

<template>
  <div class="editor">
    <ConfigPageAction>
      <div class="editor__actions">
        <UiButton
          variant="secondary"
          data-part="cancel"
          @click="emit('cancel')"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="save"
          :busy="busy"
          @click="save"
        >
          {{ say('save') }}
        </UiButton>
      </div>
    </ConfigPageAction>

    <UiNotice
      v-if="theirs"
      tone="warning"
      :title="say('conflict.title')"
      data-part="conflict"
    >
      <p>{{ say('conflict.text') }}</p>
      <UiButton
        variant="secondary"
        data-part="conflict-load"
        @click="takeTheirs"
      >
        {{ say('conflict.load') }}
      </UiButton>
    </UiNotice>
    <UiNotice
      v-if="error || (marked && missing)"
      tone="error"
      data-part="error"
    >
      {{ error ? t(problemMessageKey(error, (key) => te(key))) : say('review') }}
    </UiNotice>

    <section
      class="cfg-card editor__about"
      :aria-label="say('about')"
    >
      <UiInput
        class="editor__name"
        :model-value="draft.name"
        :label="say('name')"
        :maxlength="MAX_REPORT_NAME"
        required
        :error="marked && draft.name.trim() === '' ? say('nameRequired') : undefined"
        @update:model-value="set({ name: $event })"
      />
      <UiInput
        :model-value="draft.periodDays"
        :label="say('days')"
        :hint="say('daysHint', { max: MAX_DAYS })"
        type="number"
        :control-attrs="{ min: '1', max: String(MAX_DAYS), step: '1' }"
        required
        :error="days === undefined && (marked || draft.periodDays !== '') ? say('daysInvalid', { max: MAX_DAYS }) : undefined"
        @update:model-value="set({ periodDays: $event })"
      />
      <UiSelect
        :model-value="draft.minimumRole"
        :label="say('role')"
        :options="roles"
        @update:model-value="set({ minimumRole: $event as DashboardRole })"
      />
    </section>

    <section
      class="editor__cards"
      aria-labelledby="dashboard-cards"
    >
      <header>
        <h2 id="dashboard-cards">
          {{ say('cards') }}
        </h2>
        <p>{{ say(draft.cards.length === 0 ? 'noCards' : 'cardsHint', { max: MAX_DASHBOARD_CARDS }) }}</p>
      </header>
      <ol
        v-if="draft.cards.length > 0"
        ref="list"
      >
        <li
          v-for="(card, at) in draft.cards"
          :key="card.key"
          class="cfg-card editor__card"
        >
          <div class="editor__row">
            <button
              type="button"
              class="editor__toggle"
              data-part="card-toggle"
              :aria-expanded="open === card.key"
              :aria-label="say(open === card.key ? 'close' : 'open', { name: nameOf(card) })"
              @click="open = open === card.key ? undefined : card.key"
            >
              <UiIcon :name="open === card.key ? 'chevron-up' : 'chevron-down'" />
              <span class="editor__words">
                <span
                  class="editor__title"
                  data-part="card-name"
                >{{ nameOf(card) }}</span>
                <span class="editor__summary">{{ summaryOf(card) }}</span>
              </span>
            </button>
            <div class="editor__moves">
              <UiButton
                variant="icon"
                data-part="card-up"
                :disabled="at === 0"
                :aria-label="say('up', { name: nameOf(card) })"
                @click="move(at, -1)"
              >
                <UiIcon name="arrow-up" />
              </UiButton>
              <UiButton
                variant="icon"
                data-part="card-down"
                :disabled="at === draft.cards.length - 1"
                :aria-label="say('down', { name: nameOf(card) })"
                @click="move(at, 1)"
              >
                <UiIcon name="arrow-down" />
              </UiButton>
              <UiButton
                variant="icon"
                data-part="card-drop"
                :aria-label="say('drop', { name: nameOf(card) })"
                @click="drop(card)"
              >
                <UiIcon name="trash" />
              </UiButton>
            </div>
          </div>
          <DashboardCardForm
            v-if="open === card.key"
            :card="card"
            :sources="sources"
            :hides="hidesAgents"
            :marked="marked"
            :days="days"
            :preview="preview"
            @change="change"
          />
        </li>
      </ol>
      <div ref="adding">
        <UiButton
          variant="secondary"
          data-part="add-card"
          :disabled="draft.cards.length >= MAX_DASHBOARD_CARDS"
          @click="add"
        >
          <UiIcon name="plus" />
          {{ say('add') }}
        </UiButton>
      </div>
      <p
        class="sr-only"
        role="status"
      >
        {{ news }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  gap: var(--space-5);
  min-inline-size: 0;
}

.editor__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.editor__about {
  display: grid;
  align-items: start;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
}

.editor__cards {
  display: grid;
  gap: var(--space-3);
  min-inline-size: 0;
}

.editor__cards header {
  display: grid;
  gap: 2px;
}

.editor__cards h2,
.editor__cards header p {
  margin: 0;
}

.editor__cards h2 {
  font-size: var(--text-md);
}

.editor__cards header p {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.editor__cards ol {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.editor__card {
  display: grid;
  gap: var(--space-4);
  padding-block: var(--space-2);
  min-inline-size: 0;
  container-type: inline-size;
}

.editor__row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.editor__toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-3);
  min-block-size: var(--tap);
  min-inline-size: 0;
  padding: var(--space-1) 0;
  font: inherit;
  color: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.editor__words {
  display: grid;
  min-inline-size: 0;
}

.editor__title {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.editor__toggle:hover .editor__title {
  text-decoration: underline;
}

.editor__summary {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.editor__moves {
  display: flex;
  flex: none;
}

.editor__card > .card-form {
  padding-block: var(--space-3);
  border-block-start: 1px solid var(--color-line);
}
</style>
