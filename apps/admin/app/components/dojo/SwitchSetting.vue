<script setup lang="ts">
import { ref, useTemplateRef } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { ConfigAction } from '../../utils/config-actions';
import UiSwitch from '../ui/UiSwitch.vue';
import SettingDialog from './SettingDialog.vue';

/**
 * A setting of Dojo that is a switch (presentational): its card and, in its dialog, the switch. `on` is what is saved: a change is sent through `submit` (the API decides who may: the product's
 * administrator) on «Guardar», and read again by the page. What else the card says goes in the default slot, where else it leads in the slot `beside`, and what else the dialog says in the slot `fields`.
 */
const props = defineProps<{ title: string; purpose: string; stateOn: string; stateOff: string; label: string; hint: string; on: boolean; change: (on: boolean) => ConfigAction; submit: SubmitAction }>();
const { t } = useI18n();
const action = useDialogAction(props.submit);
const dialog = useTemplateRef<{ open: () => void }>('dialog');
const chosen = ref(true);

function fill(): void {
  // On in every case: what «Configurar» opens is on, and whoever opens one that is off came to turn it on. It stays off until it is saved.
  chosen.value = true;
  action.reset();
}

const save = async (): Promise<boolean> => chosen.value === props.on || (await action.run(props.change(chosen.value)));

defineExpose({ open: (): void => dialog.value?.open() });
</script>

<template>
  <SettingDialog
    ref="dialog"
    :title="title"
    :purpose="purpose"
    :on="on"
    :state-label="on ? stateOn : stateOff"
    :first-use="t('dojo.settings.turnOn')"
    :change="t('dojo.settings.configure')"
    :busy="action.busy.value"
    :error="action.error.value"
    :save="save"
    @opened="fill"
  >
    <slot />
    <template
      v-if="$slots.beside"
      #beside
    >
      <slot name="beside" />
    </template>
    <template #fields>
      <UiSwitch
        v-model="chosen"
        :label="label"
        :hint="hint"
        :busy="action.busy.value"
      />
      <slot name="fields" />
    </template>
  </SettingDialog>
</template>
