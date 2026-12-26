<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import ConfigCard from '../config/ConfigCard.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigFirstUse from '../config/ConfigFirstUse.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * A part of the settings of Dojo (presentational): its summary card and the one dialog that changes it. Off, the card shows the first-use moment with `firstUse`; on, `change` in its foot: both
 * open the dialog, as `open()` does from elsewhere on the page. What else the card leads to goes in the slot `beside`, at its foot. `opened` asks the caller to fill the fields (slot `fields`) with what is saved, and `save` answers whether the dialog may
 * close. The focus then goes back to what opened it, or to the card's action when the card no longer shows that.
 */
const props = defineProps<{ title: string; purpose: string; on: boolean; stateLabel: string; firstUse: string; change: string; busy: boolean; error?: string; save: () => Promise<boolean> }>();
const emit = defineEmits<{ opened: [] }>();
const { t } = useI18n();

const shown = ref(false);
const action = useTemplateRef<{ $el: HTMLElement }>('action');
let opener: Element | null = null;

function open(): void {
  opener = document.activeElement;
  emit('opened');
  shown.value = true;
}

async function close(): Promise<void> {
  shown.value = false;
  await nextTick();
  // Not every browser focuses a button that is pressed with the pointer: then the page's body is what had the focus.
  const back = opener?.isConnected && opener !== document.body ? opener : action.value?.$el;
  (back as HTMLElement | undefined)?.focus();
}

async function submit(): Promise<void> {
  if ((await props.save()) && shown.value) await close();
}

defineExpose({ open });
</script>

<template>
  <ConfigCard
    class="setting"
    :title="title"
    :purpose="purpose"
    :state="on ? 'on' : 'off'"
    :state-label="stateLabel"
  >
    <div class="setting__body">
      <slot />
      <ConfigFirstUse v-if="!on">
        <UiButton
          ref="action"
          variant="secondary"
          data-part="setting-action"
          :aria-label="t('dojo.settings.actionOf', { action: firstUse, title })"
          @click="open"
        >
          {{ firstUse }}
        </UiButton>
      </ConfigFirstUse>
      <div
        v-if="!on && $slots.beside"
        class="setting__foot cfg-card__foot"
      >
        <slot name="beside" />
      </div>
      <div
        v-else-if="on"
        class="setting__foot cfg-card__foot"
      >
        <UiButton
          ref="action"
          class="setting__change"
          variant="quiet"
          data-part="setting-action"
          :aria-label="t('dojo.settings.actionOf', { action: change, title })"
          @click="open"
        >
          {{ change }}
        </UiButton>
        <slot name="beside" />
      </div>
      <ConfigDialog
        :open="shown"
        :title="title"
        :submit-label="t('common.save')"
        :busy="busy"
        :error="error"
        @submit="submit"
        @close="close"
      >
        <slot name="fields" />
      </ConfigDialog>
    </div>
  </ConfigCard>
</template>

<style scoped>
/* The cards of a row are one height: what each holds takes the rest of it, and its action sits at the foot. */
.setting {
  grid-template-rows: auto 1fr;
}

.setting__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.setting__foot {
  margin-block-start: auto;
}

.setting__change {
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the card's */
}
</style>
