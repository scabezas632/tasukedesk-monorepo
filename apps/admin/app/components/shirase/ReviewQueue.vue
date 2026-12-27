<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import type { BulletinOutcome } from '../../composables/useBulletins';
import { bulletinTitle, isToReview, recoveredLine, sourceWords, stayingOf } from '../../utils/bulletin-alerts';
import { affectedLine, bulletinPath, sinceWords } from '../../utils/bulletins';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import AlertTag from './AlertTag.vue';
import BulletinRow from './BulletinRow.vue';
import JoinDialog from './JoinDialog.vue';
import JoinDrafts from './JoinDrafts.vue';
import ServiceName from './monitoring/ServiceName.vue';
import ShiraseLink from './ShiraseLink.vue';

/**
 * ADR-0173 §6: the drafts that wait for a person because of an alert. The ones still failing are cards; one that recovered is a line, which goes away by itself. Those of one failure are
 * joined by hand, in one of them or in another incident; `open` is what customers see, and `join` answers once the list was read again.
 */
const props = defineProps<{
  drafts: readonly BulletinSummary[];
  open: readonly BulletinSummary[];
  publishes: boolean;
  writes: boolean;
  now: number;
  join: (into: string, drafts: readonly BulletinSummary[]) => Promise<BulletinOutcome>;
}>();
const emit = defineEmits<{ discard: [draft: BulletinSummary]; joined: []; added: [id: string] }>();
const { t, te, locale } = useI18n();
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const waiting = computed(() => props.drafts.filter(isToReview));
const active = computed(() => waiting.value.filter(({ alerts }) => alerts.active > 0));
const recovered = computed(() => waiting.value.filter(({ alerts }) => alerts.active === 0));
/** What it is opened for: who may not write it only reads it. */
const opening = computed(() => t(props.writes ? 'shirase.bulletins.review.open' : 'shirase.bulletins.openIt'));

/** Where they may go besides one of them: the incidents that customers see, for who publishes, and those that somebody writes. */
const incidents = computed(() => [...(props.publishes ? props.open : []), ...props.drafts.filter((draft) => !isToReview(draft))].filter(({ kind }) => kind === 'INCIDENT'));
const joinable = computed(() => props.writes && (waiting.value.length > 1 || (waiting.value.length === 1 && incidents.value.length > 0)));
/** The ones to join are being chosen. */
const choosing = ref(false);
watch(joinable, (may) => {
  if (!may) choosing.value = false;
});
/** The ones to add to another incident, as they were when it was asked; none while nobody asks. */
const adding = shallowRef<readonly BulletinSummary[]>([]);
const busy = ref(false);
const refusal = ref<string>();

/** Opens the question of where they go, and with none closes it. */
function add(drafts: readonly BulletinSummary[]): void {
  refusal.value = undefined;
  adding.value = drafts;
}
/** With only one there is nothing to choose but where it goes. */
function start(): void {
  if (waiting.value.length === 1) return add(waiting.value);
  refusal.value = undefined;
  choosing.value = true;
}
const root = useTemplateRef<HTMLElement>('root');
async function stop(): Promise<void> {
  choosing.value = false;
  await nextTick();
  root.value?.querySelector<HTMLElement>('[data-part="join"]')?.focus();
}

const CHANGED = ['CONCURRENT_MODIFICATION', 'BULLETIN_DISCARDED', 'BULLETIN_PUBLISHED'];
const wordsOf = (code: string): string => {
  if (!CHANGED.includes(code)) return t(problemMessageKey(code, (key) => te(key)));
  return t(`shirase.bulletins.join.${code === 'CONCURRENT_MODIFICATION' ? 'changed' : 'gone'}`);
};
function tell(code: string): void {
  pushToast({ kind: 'error', message: wordsOf(code) });
}
async function send(into: string, drafts: readonly BulletinSummary[]): Promise<BulletinOutcome> {
  busy.value = true;
  refusal.value = undefined;
  const outcome = await props.join(into, drafts);
  await nextTick();
  busy.value = false;
  return outcome;
}

async function joinInOne(chosen: readonly BulletinSummary[]): Promise<void> {
  const stays = stayingOf(chosen);
  if (stays === undefined || busy.value) return;
  const outcome = await send(stays.id, chosen.filter(({ id }) => id !== stays.id));
  if (outcome.ok) {
    choosing.value = false;
    return emit('joined');
  }
  // With nothing left to join the list is as before, and there is no other place to say why.
  if (choosing.value) refusal.value = outcome.code;
  else tell(outcome.code);
}

async function addTo(incidentId: string): Promise<void> {
  const asked = adding.value;
  if (asked.length === 0 || busy.value) return;
  const outcome = await send(incidentId, asked);
  const closed = adding.value !== asked;
  if (outcome.ok) {
    if (closed) return;
    adding.value = [];
    choosing.value = false;
    return emit('added', incidentId);
  }
  // Only a refusal that says that they changed moves the question to them as they are now: after any other, whoever asked has seen nothing new.
  const left = CHANGED.includes(outcome.code) ? waiting.value.filter(({ id }) => asked.some((one) => one.id === id)) : asked;
  if (closed || left.length === 0) tell(outcome.code);
  else refusal.value = outcome.code;
  if (!closed) adding.value = left;
}
</script>

<template>
  <JoinDrafts
    v-if="choosing"
    :drafts="[...active, ...recovered]"
    :adds="incidents.length > 0"
    :busy="busy"
    :refusal="refusal && adding.length === 0 ? wordsOf(refusal) : undefined"
    @join="joinInOne"
    @add="add"
    @close="stop"
  />
  <section
    v-else-if="waiting.length > 0"
    ref="root"
    class="review"
    data-part="to-review"
  >
    <div class="review__head">
      <h2 tabindex="-1">
        {{ t('shirase.bulletins.review.title') }}
      </h2>
      <UiButton
        v-if="joinable"
        variant="quiet"
        data-part="join"
        @click="start"
      >
        <UiIcon name="merge" />{{ t(`shirase.bulletins.join.${waiting.length === 1 ? 'add' : 'start'}`) }}
      </UiButton>
    </div>
    <ul>
      <li
        v-for="draft in active"
        :key="draft.id"
        class="cfg-card alert"
        data-part="alert-card"
      >
        <p class="alert__line">
          <AlertTag active>
            {{ t('shirase.bulletins.alerts.active') }}
          </AlertTag>
          <span class="cfg-muted alert__since">{{ sinceWords(draft.alerts.firstFiredAt, saying) }}</span>
        </p>
        <h3>{{ bulletinTitle(draft, t) }}</h3>
        <p
          v-if="draft.components.length > 0"
          class="cfg-muted"
        >
          {{ affectedLine(draft.components) }}
        </p>
        <p class="cfg-muted alert__told">
          {{ t('shirase.bulletins.alerts.toldBy', { source: sourceWords(draft.alerts, saying) }, Math.max(1, draft.alerts.sources.length)) }}
          <ServiceName
            v-for="name in draft.alerts.services.names"
            :key="name"
            :name="name"
          />
          <span v-if="draft.alerts.services.more > 0">{{ t('shirase.monitoring.signals.more', { count: draft.alerts.services.more }) }}</span>
        </p>
        <p class="alert__actions">
          <ShiraseLink
            look="button"
            :to="bulletinPath(draft.id)"
          >
            {{ publishes ? t('shirase.bulletins.editor.review') : opening }}
          </ShiraseLink>
          <UiButton
            v-if="writes"
            variant="quiet"
            data-part="discard"
            :aria-label="t('shirase.bulletins.review.discardOf', { title: bulletinTitle(draft, t) })"
            @click="$emit('discard', draft)"
          >
            {{ t('shirase.bulletins.review.discard') }}
          </UiButton>
        </p>
      </li>
      <BulletinRow
        v-for="draft in recovered"
        :key="draft.id"
        class="cfg-card"
        icon="check"
        :title="bulletinTitle(draft, t)"
        :note="recoveredLine(draft.alerts, saying)"
        data-part="recovered-row"
      >
        <AlertTag :active="false">
          {{ t('shirase.bulletins.alerts.recovered') }}
        </AlertTag>
        <ShiraseLink :to="bulletinPath(draft.id)">
          {{ opening }}
        </ShiraseLink>
      </BulletinRow>
    </ul>
  </section>
  <JoinDialog
    :drafts="adding"
    :incidents="incidents"
    :now="now"
    :busy="busy"
    :refusal="refusal ? wordsOf(refusal) : undefined"
    @submit="addTo"
    @close="add([])"
  />
</template>

<style scoped>
.review,
.review ul {
  display: grid;
  gap: var(--space-4);
}

.review ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.review__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.review h2,
.alert h3 {
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.alert {
  display: grid;
  gap: var(--space-2);
}

.alert__line,
.alert__told,
.alert__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.alert__since,
.alert__told {
  font-size: var(--text-sm);
}

/* The name of a service may be longer than a phone. */
.alert__told > * {
  min-width: 0;
}
</style>
