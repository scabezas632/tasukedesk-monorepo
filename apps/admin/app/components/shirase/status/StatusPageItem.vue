<script setup lang="ts">
import type { ComponentState } from '../../../utils/bulletins';
import { shownAddress } from '../../../utils/status-pages';
import { pushToast } from '../../../utils/toasts';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiStateTag from '../../ui/UiStateTag.vue';
import UiSwitch from '../../ui/UiSwitch.vue';
import ImpactTag from '../ImpactTag.vue';

/**
 * ADR-0173 §8: a line of the list of public pages: what it shows and whether it is on, with its address while it is. Whoever enters Shirase copies the link, and only the administrator of
 * the organization changes the rest. `label` names its switch; `unseen` is why nobody sees one that is on.
 */
const props = withDefaults(
  defineProps<{ name: string; label: string; line: string; on: boolean; words: { readonly on: string; readonly off: string }; administers: boolean; state?: ComponentState; url?: string; unseen?: string; disabled?: boolean; busy?: boolean }>(),
  { state: 'OPERATIONAL', url: undefined, unseen: undefined, disabled: false, busy: false },
);
const emit = defineEmits<{ toggle: []; change: [] }>();
const { t } = useI18n();
/** Every page has the same three buttons, so each one says of which page it is. */
const named = (action: string): string => t('shirase.statusPage.action', { action, page: props.label });

async function copy(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    pushToast({ kind: 'success', message: t('shirase.statusPage.copied') });
  } catch {
    pushToast({ kind: 'error', message: t('shirase.statusPage.copyFailed') });
  }
}
</script>

<template>
  <li
    class="page"
    data-part="page"
  >
    <p class="page__name">
      <span
        class="cfg-strong"
        data-part="page-name"
      >{{ name }}</span>
      <ImpactTag
        v-if="state !== 'OPERATIONAL'"
        :state="state"
      />
    </p>
    <p
      class="cfg-muted page__line"
      data-part="page-line"
    >
      {{ line }}
    </p>
    <UiSwitch
      v-if="administers"
      class="page__switch"
      :label="label"
      :model-value="on"
      :state="on ? words.on : words.off"
      :disabled="disabled"
      :busy="busy"
      @update:model-value="emit('toggle')"
    />
    <UiStateTag
      v-else
      class="page__switch"
      :state="on ? 'on' : 'off'"
      :label="on ? words.on : words.off"
    />
    <UiNotice
      v-if="unseen"
      class="page__more"
      tone="warning"
      compact
      silent
      data-part="unseen"
    >
      {{ unseen }}
    </UiNotice>
    <div
      v-if="url"
      class="page__more page__address"
    >
      <span
        class="page__url"
        data-part="address"
      >{{ shownAddress(url) }}</span>
      <div class="page__actions">
        <UiButton
          variant="quiet"
          data-part="copy"
          :aria-label="named(t('shirase.statusPage.copy'))"
          @click="copy(url)"
        >
          <UiIcon name="copy" />{{ t('shirase.statusPage.copy') }}
        </UiButton>
        <UiButton
          variant="link"
          :href="url"
          target="_blank"
          rel="noopener"
          data-part="open"
          :aria-label="`${named(t('shirase.statusPage.open'))} ${t('shirase.statusPage.newTab')}`"
        >
          {{ t('shirase.statusPage.open') }}<UiIcon name="external" />
        </UiButton>
        <UiButton
          v-if="administers"
          variant="quiet"
          data-part="change"
          :aria-label="named(t('shirase.statusPage.change'))"
          aria-haspopup="dialog"
          @click="emit('change')"
        >
          {{ t('shirase.statusPage.change') }}
        </UiButton>
      </div>
    </div>
  </li>
</template>

<style scoped>
/* The switches of all the lines stand under each other, whatever their word says. */
.page {
  display: grid;
  grid-template:
    'name switch' auto
    'line switch' auto / minmax(0, 1fr) 8.75rem;
  column-gap: var(--space-4);
  padding: var(--space-3) var(--space-5);
}

.page__name {
  display: flex;
  flex-wrap: wrap;
  grid-area: name;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-height: 1.75rem;
  overflow-wrap: anywhere;
}

.page__line {
  grid-area: line;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.page__switch {
  grid-area: switch;
  align-self: center;
  justify-self: start;
}

.page__more {
  grid-column: 1 / -1;
  margin-block-start: var(--space-2);
}

.page__address,
.page__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-1);
}

/* It is selected whole, for whoever copies it by hand. */
.page__url {
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
  user-select: all;
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

@media (max-width: 47.99rem) {
  .page {
    grid-template:
      'name switch' auto
      'line line' auto / minmax(0, 1fr) auto;
    padding: var(--space-3) var(--space-4);
  }

  /* Under the address, the first one begins where the text does. */
  .page__actions {
    flex: 1 0 100%;
    margin-inline-start: calc(-1 * var(--space-4));
  }
}
</style>
