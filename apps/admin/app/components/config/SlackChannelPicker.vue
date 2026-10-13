<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ChosenSlackChannel, SlackChannel } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The Slack channel of a product, a team or the triage queue (docs/06), chosen from the channels the bot was invited to (presentational). A Slack Connect channel
 * (`external`) is marked, and once chosen the picker says what it will and will not receive (golden rule 2). The parent sends the choice and reads it again; the API
 * checks the channel with Slack. `editable: false` shows the channel only (an agent of the product reads it, its PRODUCT_ADMIN chooses it).
 */
const props = withDefaults(
  defineProps<{ label: string; current: ChosenSlackChannel['channel']; channels: readonly SlackChannel[]; connected: boolean; editable?: boolean; busy?: boolean }>(),
  { editable: true, busy: false },
);
const emit = defineEmits<{ choose: [channelId: string | null] }>();
const { t } = useI18n();

const selected = ref(props.current?.id ?? '');
watch(
  () => props.current?.id,
  (id) => void (selected.value = id ?? ''),
);
const nameOf = (channel: SlackChannel): string =>
  `${channel.isPrivate ? '🔒 ' : '#'}${channel.name}${channel.external ? ` (${t('slack.channels.shared')})` : ''}`;
const options = computed(() => props.channels.map((channel) => ({ value: channel.id, label: nameOf(channel) })));
const changed = computed(() => selected.value !== '' && selected.value !== props.current?.id);
</script>

<template>
  <div
    class="picker"
    data-part="slack-channel"
  >
    <p
      v-if="current"
      class="picker__current"
      data-part="current-channel"
    >
      {{ t('slack.channels.current', { name: current.name }) }}
    </p>
    <p
      v-else
      class="picker__current"
      data-part="no-channel"
    >
      {{ t('slack.channels.none') }}
    </p>
    <p
      v-if="current?.external"
      class="picker__external"
      data-part="external-note"
    >
      {{ t('slack.channels.externalNote') }}
    </p>
    <p
      v-if="!connected"
      data-part="not-connected"
    >
      {{ t('slack.channels.notConnected') }}
    </p>
    <form
      v-else-if="editable"
      class="picker__form"
      novalidate
      @submit.prevent="changed && emit('choose', selected)"
    >
      <UiSelect
        v-model="selected"
        data-part="channel-select"
        :label="label"
        :placeholder="t('slack.channels.choose')"
        :options="options"
      />
      <p
        v-if="channels.length === 0"
        class="picker__hint"
      >
        {{ t('slack.channels.empty') }}
      </p>
      <div class="picker__actions">
        <UiButton
          type="submit"
          data-part="save-channel"
          :busy="busy"
          :disabled="!changed"
        >
          {{ t('slack.channels.save') }}
        </UiButton>
        <UiButton
          v-if="current"
          variant="secondary"
          data-part="clear-channel"
          :disabled="busy"
          @click="emit('choose', null)"
        >
          {{ t('slack.channels.clear') }}
        </UiButton>
      </div>
    </form>
  </div>
</template>

<style scoped>
.picker,
.picker__form {
  display: grid;
  gap: var(--space-2);
}

.picker__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.picker__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.picker__external {
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
