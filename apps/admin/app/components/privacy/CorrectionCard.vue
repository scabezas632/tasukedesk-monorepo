<script setup lang="ts">
import { computed } from 'vue';
import type { CorrectionPreview, PersonalDataRequest } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { whoWords } from '../../utils/privacy-requests';
import type { ContactToCorrect } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';

/**
 * ADR-0191 §5: what we have of each contact of the person, to correct it, and the products where it has to be corrected too. What was corrected already is said without the values.
 * `ready`: their identity is checked. `closed`: only what was done is left.
 */
const props = defineProps<{ preview: CorrectionPreview | null | undefined; done: PersonalDataRequest['corrected']; code?: string | undefined; ready: boolean; closed: boolean }>();
const emit = defineEmits<{ correct: [contact: ContactToCorrect]; retry: [] }>();
const { t, locale } = useI18n();

const listed = (names: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names);
const contacts = computed(() =>
  (props.preview?.contacts ?? []).map((contact) => {
    const tickets = t('privacy.person.tickets', { count: contact.tickets }, contact.tickets);
    return { ...contact, detail: contact.companyName === null ? tickets : t('privacy.person.company', { company: contact.companyName, tickets }), elsewhere: listed(contact.products) };
  }),
);
/** The words of each field are written whole, so that the check of the keys finds them. */
const FIELDS: Record<PersonalDataRequest['corrected'][number]['fields'][number], string> = { NAME: 'privacy.correct.fields.NAME', EMAIL: 'privacy.correct.fields.EMAIL' };
const proof = computed(() =>
  props.done.map(({ at, by, fields, tickets }) => {
    const words = listed(fields.map((field) => t(FIELDS[field])));
    return { what: t('privacy.correct.done', { fields: words.charAt(0).toUpperCase() + words.slice(1), count: tickets }, tickets), when: t('privacy.correct.doneBy', { date: formatDate(at, locale.value), who: whoWords(by, t) }) };
  }),
);
</script>

<template>
  <ConfigCard
    :title="t('privacy.correct.title')"
    :purpose="t('privacy.correct.purpose')"
    data-part="correction"
  >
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
        v-else-if="contacts.length === 0"
        class="cfg-muted"
      >
        {{ t('privacy.correct.nobody') }}
      </p>
      <ul
        v-else
        class="people"
      >
        <li
          v-for="contact in contacts"
          :key="contact.contactId"
          class="people__one"
        >
          <div class="people__who">
            <p class="cfg-strong">
              {{ contact.displayName }}
            </p>
            <p>{{ contact.email }}</p>
            <p class="cfg-muted">
              {{ contact.detail }}
            </p>
          </div>
          <UiButton
            variant="secondary"
            data-part="correct"
            :disabled="!ready"
            :aria-label="t('privacy.correct.actionOf', { name: contact.displayName })"
            @click="emit('correct', contact)"
          >
            {{ t('privacy.correct.action') }}
          </UiButton>
          <UiNotice
            v-if="contact.products.length > 0"
            class="people__elsewhere"
            tone="warning"
            silent
          >
            {{ t('privacy.correct.elsewhere', { list: contact.elsewhere }) }}
          </UiNotice>
        </li>
      </ul>
    </template>
    <p
      v-else-if="proof.length === 0"
      class="cfg-muted"
    >
      {{ t('privacy.correct.nothingDone') }}
    </p>
    <ul
      v-if="proof.length > 0"
      class="people"
      :aria-label="t('privacy.correct.doneTitle')"
    >
      <li
        v-for="(one, index) in proof"
        :key="index"
        class="people__done"
        data-part="corrected"
      >
        <p class="cfg-strong">
          {{ one.what }}
        </p>
        <p class="cfg-muted">
          {{ one.when }}
        </p>
      </li>
    </ul>
  </ConfigCard>
</template>

<style scoped>
.people {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.people li {
  padding: var(--space-3) 0;
}

.people li + li {
  border-top: 1px solid var(--color-line);
}

.people__one {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.people__who {
  flex: 1 1 16rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.people__elsewhere {
  flex: 1 1 100%;
}

p {
  margin: 0;
}

.people .cfg-muted {
  font-size: var(--text-sm);
}
</style>
