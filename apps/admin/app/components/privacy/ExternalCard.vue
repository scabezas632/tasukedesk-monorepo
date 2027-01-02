<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { ErasurePreview } from '@tasuke/sdk';
import { byHand, isTriedAgain, reasonWords } from '../../utils/external-copies';
import type { ExternalErasure } from '../../utils/external-copies';
import { formatDate } from '../../utils/format';
import { whoWords } from '../../utils/privacy-requests';
import type { Destination, ErasureRun, SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import CopyList from './CopyList.vue';

/**
 * ADR-0191 §7: what is copied outside Tasuke Desk: how much there is until the erasure starts, and from then on how the removal of each destination goes. Only what Tasuke Desk could
 * not remove is listed, together by the reason, because that is what somebody has to do. What nobody can take back is said too.
 */
const props = defineProps<{ run: ErasureRun | null; preview: ErasurePreview | null | undefined; closed: boolean; act: SubmitPrivacy }>();
const { t, locale } = useI18n();

const FIRST = 10;
const opened = reactive(new Set<Destination>());
const started = computed(() => props.run !== null && props.run.startedAt !== null);
const nameOf = (destination: Destination): string => t(`privacy.external.destinations.${destination}`);
const countOf = (count: number): string => t('privacy.external.copies', { count }, count);

function stateOf({ doneAt, doneBy }: ExternalErasure, left: number): string {
  if (doneAt !== null) {
    const date = formatDate(doneAt, locale.value);
    return doneBy === null ? t('privacy.external.doneByItself', { date }) : t('privacy.external.done', { date, who: whoWords(doneBy, t) });
  }
  if (left > 0) return t('privacy.external.todo', { count: left }, left);
  return t(props.run?.finishedAt === null ? 'privacy.external.waiting' : 'privacy.external.working');
}
/** The rest of a destination where something is for a person. */
function restOf({ copies }: ExternalErasure): string {
  const words = (key: string, state: 'REMOVED' | 'PENDING'): string[] => {
    const count = copies.filter((copy) => copy.state === state).length;
    return count === 0 ? [] : [t(`privacy.external.${key}`, { count }, count)];
  };
  const going = words(props.run?.finishedAt === null ? 'toRemove' : 'removing', 'PENDING');
  return [...words('removed', 'REMOVED'), ...going, ...(going.length === 0 ? [] : [t('privacy.external.afterRest')])].join(' ');
}
const before = computed(() => (started.value ? [] : (props.preview?.external ?? []).filter(({ copies }) => copies > 0).map(({ destination, copies }) => ({ destination, name: nameOf(destination), count: countOf(copies) }))));
const rows = computed(() => {
  if (!started.value) return [];
  return props.run!.external.map((one) => {
    const { destination, count, copies, doneAt } = one;
    const done = doneAt !== null;
    const left = done ? [] : byHand(copies).flatMap((group) => group.copies);
    return {
      destination,
      name: nameOf(destination),
      count: countOf(count),
      done,
      state: stateOf(one, left.length),
      left: left.length > 0,
      // Saying it settles the whole destination, also what Tasuke Desk still has to remove: the API refuses it until then.
      settles: left.length > 0 && !copies.some(({ state }) => state === 'PENDING'),
      again: props.run!.finishedAt !== null && left.some(({ reason }) => isTriedAgain(reason)),
      rest: left.length > 0 ? restOf(one) : '',
      groups: byHand(opened.has(destination) ? left : left.slice(0, FIRST)),
      more: !opened.has(destination) && left.length > FIRST ? left.length : 0,
    };
  });
});
/** How many there are is only known from what the erasure would take, which may still be on its way or not have come: that is never «there is none». */
const unread = computed(() => !started.value && !props.preview);
/** What the officer chose, until it is done. */
const issues = computed(() => (props.run === null || props.run.external.some(({ destination, doneAt }) => destination === 'LINEAR' && doneAt !== null) ? undefined : t(`privacy.external.issues.${props.run.issues}`)));

const sending = ref<string>();
async function send(kind: 'erasedOutside' | 'pendingOutside' | 'retryOutside', destination: Destination): Promise<void> {
  if (sending.value !== undefined) return;
  sending.value = `${kind}:${destination}`;
  await props.act({ kind, destination });
  sending.value = undefined;
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.external.title')"
    :purpose="t('privacy.external.purpose')"
    data-part="external"
  >
    <p
      v-if="unread"
      class="cfg-muted"
    >
      {{ t('privacy.external.unread') }}
    </p>
    <p
      v-else-if="before.length + rows.length === 0"
      class="cfg-muted"
    >
      {{ t('privacy.external.none') }}
    </p>
    <ul
      v-else
      class="places"
    >
      <li
        v-for="row in before"
        :key="row.destination"
        class="places__one"
      >
        <p>
          <span class="cfg-strong">{{ row.name }}</span> <span class="cfg-muted">{{ row.count }}</span>
        </p>
        <p
          v-if="run && row.destination === 'LINEAR'"
          class="places__note"
        >
          {{ issues }}
        </p>
      </li>
      <li
        v-for="row in rows"
        :key="row.destination"
        class="places__one"
        :data-part="`outside-${row.destination}`"
      >
        <div class="places__head">
          <p class="places__name">
            <span class="cfg-strong">{{ row.name }}</span> <span class="cfg-muted">{{ row.count }}</span>
          </p>
          <span
            class="places__state"
            :data-state="row.done ? 'done' : row.left ? 'left' : 'going'"
          >{{ row.state }}</span>
        </div>
        <p
          v-if="issues && row.destination === 'LINEAR'"
          class="places__note"
        >
          {{ issues }}
        </p>
        <p
          v-if="row.rest"
          class="places__note"
          data-part="outside-rest"
        >
          {{ row.rest }}
        </p>
        <div
          v-for="group in row.groups"
          :key="group.reason ?? ''"
          class="places__group"
          data-part="outside-reason"
        >
          <p>{{ reasonWords(group.reason, row.destination, t) }}</p>
          <CopyList
            :destination="row.destination"
            :copies="group.copies"
          />
        </div>
        <div v-if="row.more > 0">
          <UiButton
            variant="link"
            @click="opened.add(row.destination)"
          >
            {{ t('privacy.external.showAll', { count: row.more }) }}
          </UiButton>
        </div>
        <div
          v-if="!closed && (row.again || row.settles || row.done)"
          class="places__actions"
        >
          <UiButton
            v-if="row.again"
            variant="secondary"
            data-part="retry-outside"
            :busy="sending === `retryOutside:${row.destination}`"
            :aria-label="t('privacy.external.retryOf', { destination: row.name })"
            @click="send('retryOutside', row.destination)"
          >
            {{ t('privacy.external.retry') }}
          </UiButton>
          <UiButton
            v-if="row.settles"
            variant="secondary"
            data-part="erased-outside"
            :busy="sending === `erasedOutside:${row.destination}`"
            :aria-label="t('privacy.external.erasedOf', { destination: row.name })"
            @click="send('erasedOutside', row.destination)"
          >
            {{ t('privacy.external.erased') }}
          </UiButton>
          <UiButton
            v-if="row.done"
            variant="link"
            data-part="pending-outside"
            :busy="sending === `pendingOutside:${row.destination}`"
            :aria-label="t('privacy.external.pendingOf', { destination: row.name })"
            @click="send('pendingOutside', row.destination)"
          >
            {{ t('privacy.external.pending') }}
          </UiButton>
        </div>
      </li>
    </ul>
    <p
      v-if="before.length > 0"
      class="cfg-muted"
    >
      {{ t('privacy.external.after') }}
    </p>
    <div
      class="impossible"
      data-part="impossible"
    >
      <h3>{{ t('privacy.external.impossibleTitle') }}</h3>
      <ul>
        <li>{{ t('privacy.external.impossible.mail') }}</li>
        <li>{{ t('privacy.external.impossible.ai') }}</li>
        <li>{{ t('privacy.external.impossible.directMessages') }}</li>
      </ul>
    </div>
  </ConfigCard>
</template>

<style scoped>
p {
  margin: 0;
}

.places {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.places__one {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) 0;
}

.places__one + .places__one {
  border-top: 1px solid var(--color-line);
}

.places__head,
.places__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
}

.places__name {
  flex: 1 1 8rem;
}

.places__state[data-state='left'] {
  font-weight: 600;
}

.places__state[data-state='going'] {
  color: var(--color-ink-muted);
}

.places__state[data-state='done'] {
  color: var(--color-success-ink);
}

.places__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.places__group {
  display: grid;
  gap: var(--space-1);
}

.impossible {
  display: grid;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.impossible h3 {
  font-size: var(--text-sm);
}

.impossible ul {
  margin: 0;
  padding-inline-start: var(--space-5);
}
</style>
