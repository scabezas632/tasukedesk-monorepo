<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { ErasurePreview } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { whoWords } from '../../utils/privacy-requests';
import type { Destination, ErasureRun, SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * ADR-0191 §7: what is copied outside Tasuke Desk, where only a person can erase it: how much there is until the erasure starts, and from then on where each copy is and who said that
 * they erased it. What nobody can take back is said too, with the reason.
 */
const props = defineProps<{ run: ErasureRun | null; preview: ErasurePreview | null | undefined; closed: boolean; act: SubmitPrivacy }>();
const { t, locale } = useI18n();

const FIRST = 10;
const opened = reactive(new Set<Destination>());
const started = computed(() => props.run !== null && props.run.startedAt !== null);
const rows = computed(() => {
  const words = (destination: Destination, count: number) => ({ destination, name: t(`privacy.external.destinations.${destination}`), count: t('privacy.external.copies', { count }, count) });
  if (!started.value) return (props.preview?.external ?? []).filter(({ copies }) => copies > 0).map(({ destination, copies }) => ({ ...words(destination, copies), done: undefined, state: '', copies: [], more: 0 }));
  return props.run!.external.map(({ destination, count, copies, doneAt, doneBy }) => ({
    ...words(destination, count),
    done: doneAt !== null,
    state: doneAt === null ? t('privacy.external.todo') : t('privacy.external.done', { date: formatDate(doneAt, locale.value), who: whoWords(doneBy ?? { displayName: null }, t) }),
    copies: opened.has(destination) ? copies : copies.slice(0, FIRST),
    more: opened.has(destination) ? 0 : Math.max(copies.length - FIRST, 0),
  }));
});
const sending = ref<Destination>();
async function settle(destination: Destination, erased: boolean): Promise<void> {
  if (sending.value !== undefined) return;
  sending.value = destination;
  await props.act({ kind: erased ? 'erasedOutside' : 'pendingOutside', destination });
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
      v-if="rows.length === 0"
      class="cfg-muted"
    >
      {{ t('privacy.external.none') }}
    </p>
    <ul
      v-else
      class="places"
    >
      <li
        v-for="row in rows"
        :key="row.destination"
        class="places__one"
      >
        <div class="places__head">
          <p class="places__name">
            <span class="cfg-strong">{{ row.name }}</span> <span class="cfg-muted">{{ row.count }}</span>
          </p>
          <span
            v-if="row.done !== undefined"
            class="places__state"
            :data-done="row.done ? 'true' : 'false'"
          >{{ row.state }}</span>
          <UiButton
            v-if="row.done !== undefined && !closed"
            :variant="row.done ? 'quiet' : 'secondary'"
            :data-part="row.done ? 'pending-outside' : 'erased-outside'"
            :busy="sending === row.destination"
            :aria-label="t(row.done ? 'privacy.external.pendingOf' : 'privacy.external.erasedOf', { destination: row.name })"
            @click="settle(row.destination, !row.done)"
          >
            {{ t(row.done ? 'privacy.external.pending' : 'privacy.external.erased') }}
          </UiButton>
        </div>
        <ul
          v-if="row.copies.length > 0"
          class="copies"
        >
          <li
            v-for="(copy, index) in row.copies"
            :key="index"
            data-part="external-copy"
          >
            {{ copy.place ? t('privacy.external.place', { ticket: copy.ticketNumber, place: copy.place }) : copy.ticketNumber }}
            <a
              v-if="copy.url"
              :href="copy.url"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="t('privacy.external.openOf', { ticket: copy.ticketNumber })"
            >{{ t('privacy.external.open') }}</a>
          </li>
        </ul>
        <div v-if="row.more > 0">
          <UiButton
            variant="quiet"
            @click="opened.add(row.destination)"
          >
            {{ t('privacy.external.showAll', { count: row.more + FIRST }) }}
          </UiButton>
        </div>
      </li>
    </ul>
    <p
      v-if="!started && rows.length > 0"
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
      </ul>
    </div>
  </ConfigCard>
</template>

<style scoped>
p {
  margin: 0;
}

.places,
.copies {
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

.places__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
}

.places__name {
  flex: 1 1 8rem;
}

.places__state[data-done='false'] {
  font-weight: 600;
}

.places__state[data-done='true'] {
  color: var(--color-success-ink);
}

.copies {
  gap: var(--space-1);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.copies a {
  display: inline-flex;
  align-items: center;
  min-height: 1.5rem;
  margin-inline-start: var(--space-2);
  font-weight: 600;
  color: var(--color-action-text);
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

@media (max-width: 47.99rem) {
  .copies a {
    min-height: var(--tap);
  }
}
</style>
