<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { DisclosurePreview, InternalTexts } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import type { SubmitPrivacy } from '../../utils/privacy-requests';
import { problemCode, problemMessageKey } from '../../utils/problem';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0191 §3: what the file leaves out, which nobody but the officer can tell whether it says something of the person: the internal texts of each ticket, read one ticket at a time,
 * and what others wrote of them in tickets that are not theirs. What the person is told of all that is written here (`v-model`), beside the texts, so both are on screen at once.
 */
type Text = InternalTexts['items'][number];
const props = defineProps<{ disclosure: DisclosurePreview; act: SubmitPrivacy; read: (ticketId: string) => Promise<InternalTexts> }>();
const extract = defineModel<string>({ required: true });
const { t, te, locale } = useI18n();

const MAX_EXTRACT = 20_000;
/** The words of each kind are written whole, so that the check of the keys finds them. */
const KINDS: Record<Text['kind'], string> = {
  NOTE: 'privacy.internal.kinds.NOTE',
  REQUEST: 'privacy.internal.kinds.REQUEST',
  ESCALATION: 'privacy.internal.kinds.ESCALATION',
  SUBJECT: 'privacy.internal.kinds.SUBJECT',
  FIELD: 'privacy.internal.kinds.FIELD',
  TAGS: 'privacy.internal.kinds.TAGS',
};
const MENTIONS: Record<DisclosurePreview['mentions'][number]['kind'], string> = { MESSAGE: 'privacy.texts.message', NOTE: 'privacy.texts.note', SUBJECT: 'privacy.texts.subject' };
const headOf = ({ kind, label, writtenAt }: Text): string => {
  const name = t(KINDS[kind], { label: label ?? '' });
  return writtenAt === null ? name : t('privacy.internal.dated', { kind: name, date: formatDate(writtenAt, locale.value) });
};

const tickets = computed(() => props.disclosure.tickets.filter(({ internal }) => internal > 0));
interface Opened {
  readonly texts?: InternalTexts['items'];
  readonly code?: string;
}
const opened = reactive(new Map<string, Opened>());
async function toggle(ticketId: string): Promise<void> {
  if (opened.has(ticketId)) return void opened.delete(ticketId);
  opened.set(ticketId, {});
  let answer: Opened;
  try {
    answer = { texts: (await props.read(ticketId)).items };
  } catch (failure) {
    answer = { code: problemCode(failure) };
  }
  if (opened.has(ticketId)) opened.set(ticketId, answer);
}
const saving = ref(false);
async function save(): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  await props.act({ kind: 'extract', text: extract.value });
  saving.value = false;
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.internal.title')"
    :purpose="t('privacy.internal.purpose')"
    data-part="internal"
  >
    <p
      v-if="tickets.length + disclosure.mentions.length === 0"
      class="cfg-muted"
    >
      {{ t('privacy.internal.none') }}
    </p>
    <ul
      v-if="tickets.length > 0"
      class="rows"
    >
      <li
        v-for="ticket in tickets"
        :key="ticket.id"
        class="rows__one"
        data-part="internal-ticket"
      >
        <div class="rows__head">
          <p class="rows__name">
            <span class="cfg-strong">{{ ticket.number }}</span> <span class="cfg-muted">{{ t('privacy.internal.count', { count: ticket.internal }, ticket.internal) }}</span>
          </p>
          <UiButton
            variant="quiet"
            data-part="read-internal"
            :aria-expanded="opened.has(ticket.id) ? 'true' : 'false'"
            :aria-label="t(opened.has(ticket.id) ? 'privacy.internal.hideOf' : 'privacy.internal.readOf', { number: ticket.number })"
            @click="toggle(ticket.id)"
          >
            {{ t(opened.has(ticket.id) ? 'privacy.internal.hide' : 'privacy.internal.read') }}
          </UiButton>
        </div>
        <template v-if="opened.has(ticket.id)">
          <UiNotice
            v-if="opened.get(ticket.id)!.code"
            tone="error"
          >
            {{ t(problemMessageKey(opened.get(ticket.id)!.code!, (key) => te(key))) }}
          </UiNotice>
          <p
            v-else-if="!opened.get(ticket.id)!.texts"
            class="cfg-muted"
            role="status"
          >
            {{ t('privacy.internal.loading') }}
          </p>
          <ul
            v-else
            class="texts"
          >
            <li
              v-for="(text, index) in opened.get(ticket.id)!.texts"
              :key="index"
              data-part="internal-text"
            >
              <p class="texts__of cfg-muted">
                {{ headOf(text) }}
              </p>
              <blockquote>{{ text.text }}</blockquote>
            </li>
          </ul>
        </template>
      </li>
    </ul>
    <template v-if="disclosure.mentions.length > 0">
      <h3>{{ t('privacy.internal.mentions') }}</h3>
      <UiNotice
        v-if="disclosure.moreMentions"
        tone="warning"
        silent
      >
        {{ t('privacy.texts.more') }}
      </UiNotice>
      <ul class="texts">
        <li
          v-for="mention in disclosure.mentions"
          :key="mention.textId"
          data-part="mention"
        >
          <p class="texts__of cfg-muted">
            <span class="cfg-strong">{{ t('privacy.texts.of', { number: mention.ticketNumber, date: formatDate(mention.writtenAt, locale) }) }}</span> · {{ t(MENTIONS[mention.kind]) }}
          </p>
          <blockquote>{{ mention.around }}</blockquote>
        </li>
      </ul>
    </template>
    <form
      class="extract"
      novalidate
      @submit.prevent="save"
    >
      <UiInput
        v-model="extract"
        multiline
        :rows="5"
        :maxlength="MAX_EXTRACT"
        :label="t('privacy.internal.extract')"
        :hint="t('privacy.internal.extractHint')"
      />
      <div class="cfg-card__foot">
        <UiButton
          type="submit"
          variant="secondary"
          data-part="save-extract"
          :busy="saving"
          :disabled="extract === disclosure.extract"
        >
          {{ t('privacy.internal.save') }}
        </UiButton>
      </div>
    </form>
  </ConfigCard>
</template>

<style scoped>
.rows,
.texts {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rows__one {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.rows__one + .rows__one {
  border-top: 1px solid var(--color-line);
}

.rows__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.texts {
  gap: var(--space-3);
}

p,
h3,
blockquote {
  margin: 0;
  overflow-wrap: anywhere;
}

h3 {
  font-size: var(--text-md);
}

blockquote {
  white-space: pre-wrap;
}

.texts__of {
  font-size: var(--text-sm);
}

.extract {
  display: grid;
  gap: var(--space-3);
}
</style>
