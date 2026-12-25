<script setup lang="ts">
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { ConfigAction } from '../../utils/config-actions';
import { problemMessageKey } from '../../utils/problem';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * A setting of Dojo that is a switch and takes effect at once (presentational): its card, the switch and, under it, why the API refused a change. `on` is what is saved: a change is sent
 * through `submit` (the API decides who may: the product's administrator) and read again by the page. `name` is its `data-part`; what else there is to say goes in the slot.
 */
const props = defineProps<{ name: string; title: string; label: string; hint: string; on: boolean; change: (on: boolean) => ConfigAction; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
</script>

<template>
  <section
    class="setting cfg-card"
    :aria-labelledby="`${name}-title`"
    :data-part="name"
  >
    <h2
      :id="`${name}-title`"
      class="setting__title"
    >
      {{ title }}
    </h2>
    <UiSwitch
      :model-value="on"
      :label="label"
      :hint="hint"
      :busy="action.busy.value"
      @update:model-value="(value) => void action.run(change(value))"
    />
    <UiNotice
      v-if="action.error.value"
      tone="error"
      compact
      :data-part="`${name}-error`"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
    <slot />
  </section>
</template>

<style scoped>
.setting {
  display: grid;
  gap: var(--space-3);
}

.setting__title {
  margin: 0;
  font-size: var(--text-lg);
}
</style>
