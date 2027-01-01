<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult } from '@tasuke/sdk';
import { addDays } from '../../../utils/calendar';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { daysOf, draftOf, MAX_DASHBOARD_CARDS, MIN_REPORTED_PRODUCTS, newCard, newDraft, productIdsOf, requestOf, sameDraft, scopeOf } from '../../../utils/report-draft';
import type { CardContent, DashboardDraft, DraftCard, DraftSources, ReportableProduct, StoredDashboard } from '../../../utils/report-draft';
import { arranged, grownTo, leastSize, newSize } from '../../../utils/report-layout';
import { defaultReportRange } from '../../../utils/satisfaction-report';
import { pushToast } from '../../../utils/toasts';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiState from '../../ui/UiState.vue';
import DashboardCanvas from './DashboardCanvas.vue';
import DashboardCardDialog from './DashboardCardDialog.vue';
import DashboardGallery from './DashboardGallery.vue';
import DashboardSettings from './DashboardSettings.vue';

/**
 * A report dashboard while it is edited (ADR-0192 §1, §4), new or `stored`: the dashboard itself, whose cards are arranged where they are, and a bar that stays in sight. Each change is a step that can
 * be undone until it is saved; what is written in a dialog is one step, once it is applied. It is sent whole, at the version that was read: when somebody else saved first nothing is lost, and whoever
 * writes chooses which version stays. `url` is where the dashboards of its kind are; with `products`, the ones it may be of, it is of several (§8).
 */
const props = defineProps<{ url: string; stored?: StoredDashboard | undefined; administers?: boolean; products?: readonly ReportableProduct[] | undefined; sources: DraftSources }>();
const emit = defineEmits<{ saved: [id: string]; dirty: [dirty: boolean]; cancel: [] }>();
const { t, te } = useI18n();
const api = useApi();
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.dashboards.editor.${key}`, params);

const start = ref<DashboardDraft>(props.stored === undefined ? newDraft() : draftOf(props.stored));
const draft = ref<DashboardDraft>(start.value);
const version = ref(props.stored?.version);
const dirty = computed(() => !sameDraft(draft.value, start.value));
watch(dirty, (now) => emit('dirty', now), { flush: 'sync' });

const past = ref<readonly DashboardDraft[]>([]);
const news = ref('');
const fresh = ref<string>();
function change(next: Partial<DashboardDraft>, words: string): void {
  const before = draft.value;
  draft.value = { ...before, ...next };
  news.value = words;
  if (sameDraft(before, draft.value)) return;
  past.value = [...past.value, before];
  fresh.value = undefined;
}
const undoing = useTemplateRef<HTMLElement>('undoing');
const focusUndo = (): void => undoing.value?.querySelector('button')?.focus();
function undo(): void {
  const before = past.value.at(-1);
  if (before === undefined) return;
  past.value = past.value.slice(0, -1);
  draft.value = before;
  news.value = say('undone');
}

const days = computed(() => daysOf(draft.value.periodDays) ?? 1);
const full = computed(() => draft.value.cards.length >= MAX_DASHBOARD_CARDS);
/** Somebody who sees the dashboard would not see a card with the figures of each agent. */
const hidesAgents = computed(() => draft.value.minimumRole === 'VIEWER' || draft.value.minimumRole === 'AGENT');
const preview = (card: ReportCardDefinition): Promise<ReportCardResult> => {
  const to = defaultReportRange(new Date()).end;
  return api<ReportCardResult>(`${props.url}/preview`, { method: 'POST', body: { ...(props.products === undefined ? {} : { productIds: draft.value.productIds }), from: addDays(to, 1 - days.value), to, card } });
};
const named = computed<DraftSources>(() => (props.products === undefined ? props.sources : { ...props.sources, reported: props.products.filter(({ id }) => draft.value.productIds.includes(id)) }));
/** One of several whose others were deleted may stay with the product it has left. */
const least = computed(() => Math.min(MIN_REPORTED_PRODUCTS, props.stored === undefined ? MIN_REPORTED_PRODUCTS : productIdsOf(props.stored).length));
const needsProducts = computed(() => props.products !== undefined && draft.value.productIds.length === 0);

/** A new dashboard starts by its name. Saving one without it asks for it, and goes on once it has it. */
const settings = ref<'open' | 'missing' | undefined>(props.stored === undefined ? 'open' : undefined);
async function applySettings(next: Pick<DashboardDraft, 'name' | 'productIds' | 'periodDays' | 'minimumRole'>): Promise<void> {
  const saving = settings.value === 'missing';
  settings.value = undefined;
  // The name a new one starts with is not a change of anything.
  if (props.stored === undefined && draft.value.name === '') draft.value = { ...draft.value, ...next };
  else change(next, '');
  if (saving) await save();
}

const canvas = useTemplateRef<{ focusOn: (key: string) => Promise<void> }>('canvas');
const choosing = ref(false);
const written = ref<{ readonly card: DraftCard; readonly added: boolean }>();
let count = 0;
const nextKey = (): string => `new-${String(++count)}`;
async function add(card: DraftCard): Promise<void> {
  change({ cards: [...draft.value.cards, card] }, say('addedTo', { name: card.title }));
  fresh.value = card.key;
  await nextTick();
  await canvas.value?.focusOn(card.key);
}
async function choose(title: string, content: CardContent): Promise<void> {
  choosing.value = false;
  await add({ ...newCard(nextKey(), draft.value.cards, content), title });
}
function writeNew(): void {
  choosing.value = false;
  written.value = { card: newCard(nextKey(), draft.value.cards), added: true };
}
async function applyCard(card: DraftCard): Promise<void> {
  const added = written.value?.added === true;
  written.value = undefined;
  if (added) return add({ ...card, place: { ...card.place, ...newSize(card.shape) } });
  const cards = draft.value.cards.map((one) => (one.key === card.key ? card : one));
  change({ cards: arranged(cards, card.key, grownTo(card.place, leastSize(card.shape))) }, say('changed', { name: card.title }));
  await canvas.value?.focusOn(card.key);
}
async function drop(card: DraftCard): Promise<void> {
  change({ cards: draft.value.cards.filter(({ key }) => key !== card.key) }, say('dropped', { name: card.title }));
  await nextTick();
  focusUndo();
}

const busy = ref(false);
const error = ref('');
/** What the API has now, when it is not what was read here. */
const theirs = ref<StoredDashboard>();
async function save(): Promise<void> {
  if (busy.value) return;
  error.value = '';
  if (draft.value.name.trim() === '' || needsProducts.value) {
    settings.value = 'missing';
    return;
  }
  busy.value = true;
  try {
    const body = requestOf(draft.value);
    const id = props.stored?.id;
    const answer = id === undefined ? await api<{ id: string }>(props.url, { method: 'POST', body }) : (await api(`${props.url}/${id}`, { method: 'PUT', body: { ...body, expectedVersion: version.value } }), { id });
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
    const latest = await api<StoredDashboard>(`${props.url}/${props.stored.id}`);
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
  past.value = [];
  theirs.value = undefined;
}
</script>

<template>
  <div
    class="editor"
    data-editor
  >
    <div
      class="editor__bar"
      data-editor-head
    >
      <div
        class="editor__about"
        data-part="editor-about"
      >
        <p>
          <strong>{{ draft.name.trim() === '' ? say('unnamed') : draft.name }}</strong>
          <span>{{ t('analytics.dashboards.lastDays', { count: days }, days) }} · {{ t(`analytics.${products === undefined ? 'dashboards' : 'organizationDashboards'}.seenBy.${draft.minimumRole}`) }}</span>
        </p>
        <UiButton
          variant="quiet"
          data-part="settings"
          @click="settings = 'open'"
        >
          <UiIcon name="gear" />
          {{ say('settings') }}
        </UiButton>
      </div>
      <div
        ref="undoing"
        class="editor__actions"
      >
        <UiButton
          variant="quiet"
          data-part="undo"
          :disabled="past.length === 0"
          @click="undo"
        >
          {{ say('undo') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="add-card"
          :disabled="full || needsProducts"
          @click="choosing = true"
        >
          <UiIcon name="plus" />
          {{ say('add') }}
        </UiButton>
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
    </div>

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
      v-if="error"
      tone="error"
      data-part="error"
    >
      {{ t(problemMessageKey(error, (key) => te(key))) }}
    </UiNotice>

    <section
      class="editor__cards"
      :aria-label="say('cards')"
    >
      <UiState
        v-if="needsProducts"
        kind="empty"
        :title="t('analytics.organizationDashboards.editor.noProducts.title')"
        :description="t('analytics.organizationDashboards.editor.noProducts.text')"
      >
        <template #actions>
          <UiButton
            data-part="choose-products"
            @click="settings = 'open'"
          >
            {{ t('analytics.organizationDashboards.editor.noProducts.choose') }}
          </UiButton>
        </template>
      </UiState>
      <template v-else-if="draft.cards.length > 0">
        <p class="editor__hint editor__hint--wide">
          {{ say('hint') }}
        </p>
        <p class="editor__hint editor__hint--narrow">
          {{ say('hintNarrow') }}
        </p>
        <DashboardCanvas
          ref="canvas"
          :cards="draft.cards"
          :days="days"
          :product-ids="draft.productIds"
          :fresh="fresh"
          :preview="preview"
          @arrange="(cards, words) => change({ cards }, words)"
          @edit="written = { card: $event, added: false }"
          @drop="drop"
        />
        <p
          v-if="full"
          class="editor__hint"
        >
          {{ say('full', { max: MAX_DASHBOARD_CARDS }) }}
        </p>
        <button
          v-else
          type="button"
          class="editor__more"
          data-part="add-card-end"
          @click="choosing = true"
        >
          <UiIcon name="plus" />
          {{ say('add') }}
        </button>
      </template>
      <UiState
        v-else
        kind="empty"
        :title="say('empty.title')"
        :description="say('empty.text')"
      >
        <template #actions>
          <UiButton
            data-part="add-card-end"
            @click="choosing = true"
          >
            <UiIcon name="plus" />
            {{ say('add') }}
          </UiButton>
        </template>
      </UiState>
      <p
        class="sr-only"
        role="status"
        data-part="editor-news"
      >
        {{ news }}
      </p>
    </section>

    <DashboardSettings
      :open="settings !== undefined"
      :settings="draft"
      :administers="administers"
      :products="products"
      :least="least"
      :marked="settings === 'missing'"
      @apply="applySettings"
      @close="settings = undefined"
    />
    <DashboardGallery
      :open="choosing"
      :scope="scopeOf(named)"
      @choose="choose"
      @own="writeNew"
      @close="choosing = false"
    />
    <DashboardCardDialog
      :card="written?.card"
      :added="written?.added === true"
      :sources="named"
      :hides="hidesAgents"
      :days="days"
      :product-ids="draft.productIds"
      :preview="preview"
      @apply="applyCard"
      @close="written = undefined"
    />
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  gap: var(--space-4);
  min-inline-size: 0;
  container-type: inline-size;
}

/* It stays in sight over a dashboard of several screens: what was just moved is undone, and saved, from where it is. */
.editor__bar {
  position: sticky;
  inset-block-start: var(--pinned-row, 0); /* under the row of the section, which is pinned too */
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.editor__about {
  display: flex;
  flex: 1 1 18rem;
  align-items: center;
  gap: var(--space-3);
  min-inline-size: 0;
}

.editor__about p {
  display: grid;
  margin: 0;
  min-inline-size: 0;
}

.editor__about strong {
  overflow-wrap: anywhere;
}

.editor__about span,
.editor__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.editor__about .btn {
  flex: none;
}

.editor__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.editor__cards {
  display: grid;
  gap: var(--space-3);
  min-inline-size: 0;
}

.editor__hint {
  margin: 0;
}

.editor__hint--wide {
  display: none;
}

.editor__more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-block-size: 3.5rem;
  font: inherit;
  font-weight: 600;
  color: var(--color-action-text);
  background: none;
  border: 2px dashed var(--color-action-text);
  border-radius: var(--radius-card);
  cursor: pointer;
}

.editor__more:hover {
  background: color-mix(in srgb, var(--color-action-text) 8%, transparent);
}

/* The width where the grid stands (`dashboard-grid.css`): under it the cards go one under the other, and the bar would take half of a phone. */
@container (min-width: 46rem) {
  .editor__hint--wide {
    display: block;
  }

  .editor__hint--narrow {
    display: none;
  }
}

@media (max-width: 47.99rem) {
  .editor__bar {
    position: static;
    padding-inline: var(--space-4);
  }
}
</style>
