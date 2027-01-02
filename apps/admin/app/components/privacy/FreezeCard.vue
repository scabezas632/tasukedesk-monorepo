<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { FreezePreview } from '@tasuke/sdk';
import { PRIVACY_HOME } from '../../utils/applications';
import { formatDate } from '../../utils/format';
import { whoWords } from '../../utils/privacy-requests';
import type { DataFreeze, SubmitPrivacy } from '../../utils/privacy-requests';
import { ticketPath } from '../../utils/ticket-links';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiState from '../ui/UiState.vue';

/**
 * ADR-0191 §5: what freezing reaches, and the open tickets, which go on only when the person accepts it: one box each, kept as it is ticked. `frozen`: it is done, and what it
 * reached is the proof; a ticket may still be accepted after. `closed`: only the proof is left.
 */
const props = defineProps<{ preview: FreezePreview | null | undefined; frozen: DataFreeze | null; code?: string | undefined; closed: boolean; readsTickets: boolean; act: SubmitPrivacy }>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();

const words = (counts: { readonly tickets: number; readonly goingOn: number }, done: boolean): string => {
  const frozen = t(done ? 'privacy.freeze.doneTickets' : 'privacy.freeze.tickets', { count: counts.tickets }, counts.tickets);
  return counts.goingOn === 0 ? frozen : `${frozen} ${t(done ? 'privacy.freeze.doneGoingOn' : 'privacy.freeze.goingOn', { count: counts.goingOn }, counts.goingOn)}`;
};
/** What was ticked and is on its way; it goes back when it could not be kept. */
const wanted = reactive(new Map<string, boolean>());
const open = computed(() => (props.closed ? [] : (props.preview?.open ?? [])).map((ticket) => ({ ...ticket, accepted: wanted.get(ticket.id) ?? ticket.accepted })));
async function accept(ticketId: string, on: boolean): Promise<void> {
  wanted.set(ticketId, on);
  await props.act({ kind: on ? 'accept' : 'doNotAccept', ticketId });
  if (wanted.get(ticketId) === on) wanted.delete(ticketId);
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.freeze.title')"
    :purpose="t('privacy.freeze.purpose')"
    data-part="freeze"
  >
    <div
      v-if="frozen"
      class="words"
      data-part="frozen-proof"
    >
      <p class="cfg-strong">
        {{ t('privacy.freeze.done', { date: formatDate(frozen.at, locale), who: whoWords(frozen.by, t) }) }}
      </p>
      <p>{{ words(frozen, true) }}</p>
      <p>
        <NuxtLink :to="`${PRIVACY_HOME}?tab=frozen`">
          {{ t('privacy.freeze.whereToUnfreeze') }}
        </NuxtLink>
      </p>
    </div>
    <template v-if="!closed">
      <UiState
        v-if="!preview && code"
        kind="error"
        compact
        :code="code"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="emit('retry')"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="!preview"
        kind="loading"
        compact
        :title="t('config.loading')"
      />
      <p
        v-else-if="preview.contacts.length === 0"
        class="cfg-muted"
      >
        {{ t('privacy.freeze.nobody') }}
      </p>
      <template v-else>
        <p
          v-if="!frozen"
          class="cfg-strong"
          role="status"
          data-part="freeze-counts"
        >
          {{ words(preview.counts, false) }}
        </p>
        <div
          v-if="open.length > 0"
          class="words"
        >
          <h3>{{ t('privacy.freeze.openTitle') }}</h3>
          <p>{{ t(frozen ? 'privacy.freeze.openAfter' : 'privacy.freeze.open') }}</p>
        </div>
        <ul
          v-if="open.length > 0"
          class="tickets"
        >
          <li
            v-for="ticket in open"
            :key="ticket.id"
            class="tickets__one"
            data-part="open-ticket"
          >
            <p>
              <NuxtLink
                v-if="readsTickets"
                class="tickets__number"
                :to="ticketPath(ticket.id)"
              >
                {{ ticket.number }}
              </NuxtLink>
              <span
                v-else
                class="tickets__number"
              >{{ ticket.number }}</span>
              {{ ticket.subject ?? t('privacy.erasure.noSubject') }}
            </p>
            <p class="cfg-muted">
              {{ t('privacy.freeze.openedAt', { date: formatDate(ticket.openedAt, locale) }) }}
            </p>
            <UiCheckbox
              :label="t('privacy.freeze.accepts', { number: ticket.number })"
              :model-value="ticket.accepted"
              @update:model-value="(on: boolean) => accept(ticket.id, on)"
            />
          </li>
        </ul>
        <p class="cfg-muted">
          {{ t('privacy.freeze.later') }}
        </p>
      </template>
    </template>
  </ConfigCard>
</template>

<style scoped>
.words {
  display: grid;
  gap: var(--space-1);
}

p,
h3 {
  margin: 0;
}

h3 {
  font-size: var(--text-md);
}

.tickets {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tickets__one {
  padding: var(--space-3) 0;
  overflow-wrap: anywhere;
}

.tickets__one + .tickets__one {
  border-top: 1px solid var(--color-line);
}

.tickets__one .cfg-muted {
  font-size: var(--text-sm);
}

.tickets__number {
  font-family: var(--font-title);
  font-weight: 700;
}

a {
  color: var(--color-action-text);
}
</style>
