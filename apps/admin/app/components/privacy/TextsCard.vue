<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { ErasurePreview } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import type { SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiNotice from '../ui/UiNotice.vue';

/** ADR-0191 §4: what others wrote of the person in tickets that are not theirs. It stays unless the officer chooses it, one by one: nobody else can tell whether it says something of them. */
const props = defineProps<{ preview: ErasurePreview; locked: boolean; act: SubmitPrivacy }>();
const { t, locale } = useI18n();

/** What was ticked and is on its way; it goes back when it could not be kept. */
const wanted = reactive(new Map<string, boolean>());
const texts = computed(() => props.preview.mentions.map((mention) => ({ ...mention, erased: wanted.get(mention.messageId) ?? mention.erased, name: t('privacy.texts.of', { number: mention.ticketNumber, date: formatDate(mention.writtenAt, locale.value) }) })));
async function choose(messageId: string, erase: boolean): Promise<void> {
  wanted.set(messageId, erase);
  await props.act({ kind: erase ? 'eraseText' : 'leaveText', messageId });
  if (wanted.get(messageId) === erase) wanted.delete(messageId);
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.texts.title')"
    :purpose="t('privacy.texts.purpose')"
    data-part="texts"
  >
    <UiNotice
      v-if="preview.moreMentions"
      tone="warning"
      silent
    >
      {{ t('privacy.texts.more') }}
    </UiNotice>
    <ul class="texts">
      <li
        v-for="text in texts"
        :key="text.messageId"
        class="texts__one"
        data-part="mention"
      >
        <p class="texts__of cfg-muted">
          <span class="cfg-strong">{{ text.name }}</span> · {{ t(text.internal ? 'privacy.texts.note' : 'privacy.texts.message') }}
        </p>
        <blockquote>{{ text.around }}</blockquote>
        <UiCheckbox
          v-if="!locked"
          :label="t('privacy.texts.erase')"
          :model-value="text.erased"
          @update:model-value="(erase: boolean) => choose(text.messageId, erase)"
        />
        <p
          v-else-if="text.erased"
          class="cfg-strong"
        >
          {{ t('privacy.erasure.erased') }}
        </p>
      </li>
    </ul>
  </ConfigCard>
</template>

<style scoped>
.texts {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.texts__one {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-3) 0;
}

.texts__one + .texts__one {
  border-top: 1px solid var(--color-line);
}

.texts p,
.texts blockquote {
  margin: 0;
  overflow-wrap: anywhere;
}

.texts__of {
  font-size: var(--text-sm);
}
</style>
