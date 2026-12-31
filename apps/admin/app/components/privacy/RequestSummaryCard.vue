<script setup lang="ts">
import { computed } from 'vue';
import type { PersonalDataRequest } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { requestDayWords, dueWords, mayExtend, presses, progressWords, whoWords } from '../../utils/privacy-requests';
import { ticketPath } from '../../utils/ticket-links';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';

/** ADR-0191 §1, §8: who asked, until when, and what is known of them; of a closed one, the proof, which does not say who it was. `readsTickets`: whoever only attends requests opens no ticket. */
const props = defineProps<{ request: PersonalDataRequest; now: number; readsTickets: boolean }>();
const emit = defineEmits<{ ask: [what: 'identity' | 'extend'] }>();
const { t, locale } = useI18n();

const open = computed(() => props.request.outcome === null);
const person = computed(() => {
  const { person: who } = props.request;
  if (who === null) return t('privacy.forgotten');
  return who.name === null ? who.email : t('privacy.person.contact', { name: who.name, email: who.email });
});
const due = computed(() => {
  const date = requestDayWords(props.request.dueOn, locale.value);
  return open.value ? t('privacy.summary.dueWords', { date, words: dueWords(props.request.dueOn, props.now, t) }) : date;
});
const extended = computed(() => {
  const { extension } = props.request;
  return extension && t('privacy.summary.extended', { date: formatDate(extension.at, locale.value), who: whoWords(extension.by, t), reason: t(`privacy.extensionReasons.${extension.reason}`) });
});
const outcome = computed(() => {
  const { outcome: end } = props.request;
  return end && t('privacy.summary.outcomeBy', { outcome: progressWords(props.request, props.now, locale.value, t), date: formatDate(end.at, locale.value), who: whoWords(end.by, t) });
});
</script>

<template>
  <ConfigCard
    :title="t('privacy.summary.title')"
    :purpose="t(open ? 'privacy.summary.purpose' : 'privacy.summary.closedPurpose')"
  >
    <dl
      class="facts"
      data-part="request-facts"
    >
      <div v-if="outcome">
        <dt>{{ t('privacy.summary.outcome') }}</dt>
        <dd class="cfg-strong">
          {{ outcome }}
        </dd>
      </div>
      <div>
        <dt>{{ t('privacy.summary.person') }}</dt>
        <dd :class="{ 'cfg-muted': request.person === null }">
          {{ person }}
        </dd>
      </div>
      <div>
        <dt>{{ t('privacy.summary.askedOn') }}</dt>
        <dd>{{ requestDayWords(request.askedOn, locale) }}</dd>
      </div>
      <div>
        <dt>{{ t('privacy.summary.due') }}</dt>
        <dd :class="{ late: open && presses(request.dueOn, now) }">
          {{ due }}
        </dd>
        <dd
          v-if="extended"
          class="cfg-muted"
        >
          {{ extended }}
        </dd>
        <dd v-if="mayExtend(request, now)">
          <UiButton
            variant="link"
            data-part="extend"
            @click="emit('ask', 'extend')"
          >
            {{ t('privacy.summary.extend') }}
          </UiButton>
        </dd>
      </div>
      <div>
        <dt>{{ t('privacy.summary.identity') }}</dt>
        <dd>{{ t(request.identityCheck === null ? 'privacy.summary.identityPending' : `privacy.identity.${request.identityCheck}`) }}</dd>
        <dd v-if="open">
          <UiButton
            variant="link"
            data-part="check-identity"
            @click="emit('ask', 'identity')"
          >
            {{ t(request.identityCheck === null ? 'privacy.summary.checkIdentity' : 'privacy.summary.changeIdentity') }}
          </UiButton>
        </dd>
      </div>
      <div
        v-if="request.ticket"
        data-part="request-ticket"
      >
        <dt>{{ t('privacy.summary.ticket') }}</dt>
        <dd>
          <NuxtLink
            v-if="readsTickets"
            :to="ticketPath(request.ticket.id)"
          >
            {{ request.ticket.number }}
          </NuxtLink>
          <template v-else>
            {{ request.ticket.number }}
          </template>
        </dd>
      </div>
      <div>
        <dt>{{ t('privacy.summary.registered') }}</dt>
        <dd>{{ t('privacy.summary.registeredBy', { date: formatDate(request.openedAt, locale), who: whoWords(request.openedBy, t) }) }}</dd>
      </div>
    </dl>
  </ConfigCard>
</template>

<style scoped>
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
  gap: var(--space-4);
  min-width: 0; /* as many columns as fit, never the ones that would fit at the widest */
  margin: 0;
}

.facts dt {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.facts a {
  font-weight: 600;
  color: var(--color-action-text);
}

.late {
  font-weight: 600;
  color: var(--color-error-line);
}
</style>
