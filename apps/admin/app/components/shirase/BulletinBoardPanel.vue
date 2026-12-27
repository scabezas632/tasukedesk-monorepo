<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue';
import type { BulletinBoard, BulletinSummary, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinOutcome } from '../../composables/useBulletins';
import { bulletinTitle, isToReview } from '../../utils/bulletin-alerts';
import {
  affectedLine,
  bulletinPath,
  CLOSED_PATH,
  countedWords,
  DISCARDED_PATH,
  elapsedWords,
  groupCards,
  maintenancesOf,
  momentWords,
  onlyCompanies,
  silentMinutes,
  sinceWords,
  timeToday,
  worstImpact,
} from '../../utils/bulletins';
import type { GroupCard } from '../../utils/bulletins';
import { asSentence, maintenanceLine, momentOn, overdue, untilWords, windowWords } from '../../utils/maintenance';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import UiTasu from '../ui/UiTasu.vue';
import BulletinRow from './BulletinRow.vue';
import DiscardDialog from './DiscardDialog.vue';
import DraftTag from './DraftTag.vue';
import ImpactTag from './ImpactTag.vue';
import ReviewQueue from './ReviewQueue.vue';
import ShiraseLink from './ShiraseLink.vue';
import StageTag from './StageTag.vue';

/**
 * ADR-0173 §2: the home of Shirase. What an alert left to review comes first; then the state of each group, a card for each open incident and each maintenance in progress, and a row
 * for those still to come, the drafts and the way to what is over. While the organization has no component, the three steps to get there. `now` is the clock of the panel: how long
 * ago, how long without news and which hour of a maintenance came without its stage age with it. `discard` and `join` answer once the list was read again.
 */
const props = defineProps<{
  board: BulletinBoard;
  catalog: ServiceCatalog;
  publishes: boolean;
  drafts: boolean;
  administers: boolean;
  now: number;
  discard: (draft: BulletinSummary) => Promise<BulletinOutcome>;
  join: (into: string, drafts: readonly BulletinSummary[]) => Promise<BulletinOutcome>;
}>();
defineEmits<{ added: [id: string] }>();
const { t, te, locale } = useI18n();

const noComponents = computed(() => props.catalog.components.length === 0 && props.catalog.groups.every((group) => group.components.length === 0));
const nothing = computed(() => props.board.open.length === 0 && props.board.drafts.length === 0 && over.value === undefined);
/** With no component there is nothing to write about: what exists from before is still listed. */
const firstUse = computed(() => noComponents.value && nothing.value);
/** The way to the closed ones, or to the discarded drafts when there is nothing else there. */
const over = computed(() => {
  const { closedCount, discardedCount } = props.board;
  if (closedCount > 0) return { words: t('shirase.bulletins.closedCount', { count: closedCount }, closedCount), to: CLOSED_PATH };
  return discardedCount > 0 ? { words: t('shirase.bulletins.discardedCount', { count: discardedCount }, discardedCount), to: DISCARDED_PATH } : undefined;
});
/** The drafts in which no alert waits for anybody. */
const writing = computed(() => props.board.drafts.filter((draft) => !isToReview(draft)));
const cards = computed(() => groupCards(props.catalog, props.board.open));
const maintenances = computed(() => maintenancesOf(props.board.open));
const planned = computed(() => maintenances.value.filter(({ stage }) => stage === 'SCHEDULED'));
const current = computed(() => [...props.board.open.filter(({ kind }) => kind === 'INCIDENT'), ...maintenances.value.filter(({ stage }) => stage !== 'SCHEDULED')]);
const steps = [
  { id: 'components', to: '/shirase/components' },
  { id: 'publisher', to: '/platform/agents' },
  { id: 'publish', to: undefined },
] as const;

const nameOf = (displayName: string | null): string => displayName ?? t('shirase.bulletins.someone');
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));

/** What a group has open: its incidents, or else its maintenance. */
function openIn({ open, maintenance }: GroupCard): string {
  const { startsAt = null, endsAt = null } = maintenance?.schedule ?? {};
  if (open > 0 || maintenance === undefined || startsAt === null) return t('shirase.bulletins.openCount', { count: open }, open);
  if (maintenance.stage === 'SCHEDULED') return t('shirase.bulletins.maintenanceOn', { when: momentOn(startsAt, saying.value) });
  const now = t('shirase.bulletins.maintenanceNow');
  return endsAt === null || overdue(maintenance, props.now) !== undefined ? now : `${now}, ${untilWords(endsAt, saying.value)}`;
}

/** Since when an incident is open, or until when a maintenance goes on. */
function span(bulletin: BulletinSummary): string {
  const { startedAt, schedule } = bulletin;
  if (schedule !== null) return schedule.endsAt === null || overdue(bulletin, props.now) !== undefined ? '' : asSentence(untilWords(schedule.endsAt, saying.value));
  return startedAt === null ? '' : sinceWords(startedAt, saying.value);
}

function lastUpdate({ lastUpdate: update }: BulletinSummary): string {
  if (update === null) return '';
  const time = timeToday(update.at, props.now, locale.value);
  const name = nameOf(update.author.displayName);
  return time === undefined ? t('shirase.bulletins.lastUpdateDate', { date: momentWords(update.at, props.now, locale.value), name }) : t('shirase.bulletins.lastUpdateTime', { time, name });
}

/** What asks for somebody: an incident without news, or a maintenance whose hour came without its stage. */
function forgotten(bulletin: BulletinSummary): string | undefined {
  const { kind, lastUpdate: update, schedule } = bulletin;
  if (kind === 'INCIDENT') {
    const minutes = update === null ? undefined : silentMinutes(update.at, props.now);
    return minutes === undefined ? undefined : t('shirase.bulletins.silent', { elapsed: elapsedWords(minutes * 60_000) });
  }
  const hour = overdue(bulletin, props.now);
  const came = hour === 'START' ? schedule?.startsAt : hour === 'END' ? schedule?.endsAt : undefined;
  return came === undefined || came === null ? undefined : t(`shirase.bulletins.${hour === 'START' ? 'lateStart' : 'lateEnd'}`, { when: momentOn(came, saying.value) });
}

/** «iBuilder · Ingreso. Solo 3 empresas»: nothing is said of one for every company. */
const about = ({ components, companyCount }: BulletinSummary, ...more: string[]): string =>
  [affectedLine(components) || t('shirase.bulletins.untitledComponents'), ...more, onlyCompanies(companyCount, t)].filter(Boolean).join('. ');
const plannedLine = (bulletin: BulletinSummary): string => about(bulletin, ...(bulletin.schedule === null ? [] : [asSentence(windowWords(bulletin.schedule, saying.value))]));
const draftLine = (draft: BulletinSummary): string =>
  [about(draft, ...(draft.kind === 'INCIDENT' ? [] : [maintenanceLine(draft.schedule, saying.value)])), t('shirase.bulletins.draftBy', { name: nameOf(draft.createdBy?.displayName ?? null) })].join('. ');

const root = useTemplateRef<HTMLElement>('root');
/** The card that had the focus is gone, and its button with it: it goes on to the title of what is left. */
async function toHeading(): Promise<void> {
  await nextTick();
  root.value?.querySelector<HTMLElement>('h2[tabindex]')?.focus();
}
/** The draft that somebody asks to discard, as it was then: if it changed meanwhile, whoever asked is told before it goes. */
const asked = shallowRef<BulletinSummary>();
/** The same one, as it is now. */
const askedNow = computed(() => props.board.drafts.find(({ id }) => id === asked.value?.id) ?? asked.value);
const busy = ref(false);
const refusal = ref<string>();
function ask(draft: BulletinSummary): void {
  refusal.value = undefined;
  asked.value = draft;
}
async function discardIt(): Promise<void> {
  const draft = asked.value;
  if (draft === undefined || busy.value) return;
  busy.value = true;
  const outcome = await props.discard(draft);
  await nextTick();
  busy.value = false;
  const waiting = asked.value === draft;
  const left = props.board.drafts.find(({ id }) => id === draft.id);
  if (!outcome.ok && waiting && left !== undefined) {
    refusal.value = outcome.code;
    // Only the refusal that says that it changed moves the question to the draft as it is now.
    if (outcome.code === 'CONCURRENT_MODIFICATION') asked.value = left;
    return;
  }
  if (!outcome.ok) pushToast({ kind: 'error', message: t(problemMessageKey(outcome.code, (key) => te(key))) });
  if (!waiting) return;
  asked.value = undefined;
  await toHeading();
}
</script>

<template>
  <div
    ref="root"
    class="board"
  >
    <section
      v-if="firstUse"
      class="cfg-card first"
      data-part="first-use"
    >
      <header class="first__head">
        <UiTasu
          pose="at-work"
          height="6rem"
        />
        <div>
          <h2>{{ t('shirase.bulletins.firstUse.title') }}</h2>
          <p class="cfg-muted">
            {{ t('shirase.bulletins.firstUse.text') }}
          </p>
        </div>
      </header>
      <ol class="first__steps">
        <li
          v-for="(step, index) in steps"
          :key="step.id"
          class="first__step"
          data-part="step"
        >
          <span
            class="first__number"
            :class="{ 'first__number--next': index === 0 }"
            aria-hidden="true"
          >{{ index + 1 }}</span>
          <div class="first__words">
            <p class="cfg-strong">
              {{ t(`shirase.bulletins.firstUse.${step.id}.title`) }}
            </p>
            <p class="cfg-muted">
              {{ t(`shirase.bulletins.firstUse.${step.id}.text`) }}
            </p>
          </div>
          <ShiraseLink
            v-if="administers && step.to"
            :look="index === 0 ? 'action' : 'button'"
            :to="step.to"
          >
            {{ t(`shirase.bulletins.firstUse.${step.id}.action`) }}
          </ShiraseLink>
        </li>
      </ol>
    </section>

    <template v-else>
      <ReviewQueue
        :drafts="board.drafts"
        :open="board.open"
        :publishes="publishes"
        :writes="drafts"
        :now="now"
        :join="join"
        @discard="ask"
        @joined="toHeading"
        @added="(id) => $emit('added', id)"
      />
      <ul
        v-if="cards.length > 0"
        class="board__groups"
        :aria-label="t('shirase.bulletins.groups')"
      >
        <li
          v-for="card in cards"
          :key="card.id"
          class="cfg-card board__group"
          data-part="state-card"
        >
          <div class="board__group-head">
            <h2>{{ card.name ?? t('shirase.bulletins.ungrouped') }}</h2>
            <ImpactTag :state="card.state" />
          </div>
          <p class="cfg-muted">
            {{ openIn(card) }}
          </p>
        </li>
      </ul>

      <UiState
        v-if="nothing"
        kind="empty"
        :title="t('shirase.bulletins.empty.title')"
        :description="t(drafts ? 'shirase.bulletins.empty.text' : 'shirase.bulletins.empty.readOnly')"
        data-part="calm"
      />
      <template v-else>
        <h2
          class="board__title"
          tabindex="-1"
        >
          {{ t('shirase.bulletins.open') }}
        </h2>
        <p
          v-if="current.length === 0"
          class="cfg-muted"
        >
          {{ t('shirase.bulletins.noneOpen') }}
        </p>
        <ul
          v-else
          class="board__list"
        >
          <li
            v-for="bulletin in current"
            :key="bulletin.id"
            class="cfg-card open"
            :class="{ 'open--counted': countedWords(bulletin, t) }"
            data-part="open-card"
          >
            <p class="open__line">
              <ImpactTag
                v-if="bulletin.kind === 'INCIDENT'"
                :state="worstImpact(bulletin.components) ?? 'DEGRADED'"
              />
              <StageTag :stage="bulletin.stage" />
              <span class="cfg-muted open__since">{{ span(bulletin) }}</span>
              <span
                v-if="forgotten(bulletin)"
                class="forgotten open__forgotten"
                :data-part="bulletin.kind === 'INCIDENT' ? 'silent' : 'late'"
              >
                <UiIcon
                  name="clock"
                  :size="16"
                />{{ forgotten(bulletin) }}
              </span>
            </p>
            <h3>{{ bulletin.title }}</h3>
            <p class="cfg-muted">
              {{ about(bulletin) }}
            </p>
            <p
              v-if="bulletin.lastUpdate"
              class="open__text"
            >
              {{ bulletin.lastUpdate.text }}
            </p>
            <p class="cfg-muted open__meta">
              {{ lastUpdate(bulletin) }}<span
                v-if="countedWords(bulletin, t)"
                class="open__counted"
              >. {{ countedWords(bulletin, t, 'short') }}</span>
            </p>
            <dl
              v-if="countedWords(bulletin, t)"
              class="open__figures"
            >
              <div
                v-if="bulletin.affectedCount"
                class="open__figure"
              >
                <dt>{{ t('shirase.bulletins.affected.label', bulletin.affectedCount) }}</dt>
                <dd>{{ bulletin.affectedCount }}</dd>
              </div>
              <div
                v-if="bulletin.linkedTicketCount"
                class="open__figure"
              >
                <dt>{{ t('shirase.bulletins.linked.label', bulletin.linkedTicketCount) }}</dt>
                <dd>{{ bulletin.linkedTicketCount }}</dd>
              </div>
            </dl>
            <p class="open__actions">
              <ShiraseLink
                v-if="publishes"
                look="button"
                :to="{ path: bulletinPath(bulletin.id), query: { publish: '1' } }"
              >
                <UiIcon name="edit" />{{ t('shirase.bulletins.publishUpdate') }}
              </ShiraseLink>
              <ShiraseLink :to="bulletinPath(bulletin.id)">
                {{ t('shirase.bulletins.view') }}
              </ShiraseLink>
            </p>
          </li>
        </ul>

        <ul
          v-if="planned.length > 0 || writing.length > 0 || over"
          class="cfg-card board__rows"
          :aria-label="t('shirase.bulletins.drafts')"
        >
          <BulletinRow
            v-for="bulletin in planned"
            :key="bulletin.id"
            icon="calendar"
            :title="bulletin.title"
            :note="plannedLine(bulletin)"
            data-part="planned-row"
          >
            <span
              v-if="forgotten(bulletin)"
              class="forgotten"
              data-part="late"
            >
              <UiIcon
                name="clock"
                :size="16"
              />{{ forgotten(bulletin) }}
            </span>
            <StageTag :stage="bulletin.stage" />
            <ShiraseLink :to="bulletinPath(bulletin.id)">
              {{ t('shirase.bulletins.openIt') }}
            </ShiraseLink>
          </BulletinRow>
          <BulletinRow
            v-for="draft in writing"
            :key="draft.id"
            icon="edit"
            :title="bulletinTitle(draft, t)"
            :note="draftLine(draft)"
            data-part="draft-row"
          >
            <DraftTag />
            <ShiraseLink :to="bulletinPath(draft.id)">
              {{ t(drafts ? 'shirase.bulletins.keepWriting' : 'shirase.bulletins.openIt') }}
            </ShiraseLink>
          </BulletinRow>
          <BulletinRow
            v-if="over"
            icon="check"
            :title="over.words"
            data-part="closed-row"
          >
            <ShiraseLink :to="over.to">
              {{ t('shirase.bulletins.seeAll') }}
            </ShiraseLink>
          </BulletinRow>
        </ul>
      </template>
      <DiscardDialog
        :open="asked !== undefined"
        :alerts="askedNow?.alerts ?? null"
        :known="asked?.alerts?.total ?? 0"
        :busy="busy"
        :refusal="refusal"
        @discard="discardIt"
        @close="asked = undefined"
      />
    </template>
  </div>
</template>

<style scoped>
.board {
  display: grid;
  gap: var(--space-4);
}

.board ul,
.board ol {
  margin: 0;
  padding: 0;
  list-style: none;
}

.board__groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
  gap: var(--space-4);
}

.board__group {
  display: grid;
  gap: var(--space-2);
  align-content: start;
}

.board__group-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
}

.board__group-head h2 {
  min-width: 0;
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.board__title {
  font-size: var(--text-md);
}

.board .board__list {
  display: grid;
  gap: var(--space-4);
}

.open {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
}

/* The figures stand at the right of what the card says, under its first line; a phone has them in the line of the last update instead. */
.open--counted {
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: var(--space-5);
}

.open > * {
  grid-column: 1;
}

.open > .open__line {
  grid-column: 1 / -1;
}

.open > .open__figures {
  grid-area: 2 / 2 / span 3;
  align-self: start;
  display: flex;
  gap: var(--space-5);
  margin: 0;
}

.open__counted {
  display: none;
}

/* The term comes first in the page and the number is drawn first. */
.open__figure {
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
}

.open__figure dt {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.open__figure dd {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
}

.open__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.open__since,
.open__meta {
  font-size: var(--text-sm);
}

.forgotten {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
}

.forgotten :deep(svg) {
  color: var(--color-warning-line);
}

.open__forgotten {
  margin-inline-start: auto;
}

.open h3 {
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.open__text {
  max-width: 80ch;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.open__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}

.board .board__rows {
  display: grid;
  padding: 0;
}

.first {
  display: grid;
  gap: var(--space-3);
  max-width: 44rem;
}

.first__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
}

.first__head > div {
  flex: 1 1 14rem;
}

.first__head h2 {
  font-size: var(--text-lg);
}

.first__step {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-4);
  padding-block: var(--space-3);
}

.first__step + .first__step {
  border-top: 1px solid var(--color-line);
}

.first__number {
  display: grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  font-weight: 800;
  border: 1px solid var(--color-line-strong);
  border-radius: 50%;
}

.first__number--next {
  color: var(--color-action-ink);
  background: var(--color-action);
  border-color: transparent;
}

.first__words {
  flex: 1 1 14rem;
}

@media (max-width: 47.99rem) {
  /* A phone goes straight to what is open (DESIGN.md: one column, the action first). */
  .board__groups {
    display: none !important;
  }

  .open--counted {
    grid-template-columns: minmax(0, 1fr);
  }

  .open > .open__figures {
    display: none;
  }

  .open__counted {
    display: inline;
  }
}
</style>
