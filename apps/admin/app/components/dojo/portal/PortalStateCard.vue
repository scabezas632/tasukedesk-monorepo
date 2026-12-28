<script setup lang="ts">
import { computed } from 'vue';
import type { AcademyPortal } from '@tasuke/sdk';
import ConfigCard from '../../config/ConfigCard.vue';
import InstallationCopyField from '../../installation/InstallationCopyField.vue';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';

/** ADR-0176 §1, §2 (presentational): whether the portal is on, where, and while it is off what it still needs, as it is being written. Turning it on or off is asked for apart from «Guardar». */
export type PortalNeed = 'domain' | 'accountName' | 'signInUrl' | 'identity';
const props = defineProps<{ portal: AcademyPortal; missing: readonly PortalNeed[]; identityTo: string; busy: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const { t, locale } = useI18n();

const needs = computed(() => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(props.missing.map((need) => t(`dojo.portal.state.needs.${need}`))));
const lost = computed(() => props.portal.on && props.portal.url === null);
</script>

<template>
  <ConfigCard
    :title="t('dojo.portal.state.title')"
    :purpose="t('dojo.portal.state.purpose')"
    :state="portal.on ? 'on' : 'off'"
  >
    <UiNotice
      v-if="lost"
      tone="error"
      silent
      data-part="portal-lost"
    >
      {{ t('dojo.portal.state.lost', { domain: portal.domain ?? '' }) }}
    </UiNotice>
    <div
      v-else-if="portal.on && portal.url"
      class="where"
      data-part="portal-address"
    >
      <InstallationCopyField
        :label="t('dojo.portal.state.address')"
        :value="portal.url"
      />
      <UiButton
        variant="link"
        :href="portal.url"
        target="_blank"
        rel="noopener"
        data-part="portal-open"
        :aria-label="`${t('dojo.portal.state.open')} ${t('shirase.statusPage.newTab')}`"
      >
        {{ t('dojo.portal.state.open') }}<UiIcon name="external" />
      </UiButton>
    </div>
    <p
      v-if="!portal.on"
      class="cfg-muted"
      data-part="portal-missing"
      role="status"
    >
      {{ missing.length > 0 ? t('dojo.portal.state.missing', { needs }) : t('dojo.portal.state.ready') }}
    </p>
    <UiNotice
      v-if="missing.includes('identity')"
      tone="warning"
      silent
    >
      {{ t('dojo.portal.state.unidentified') }}
      <NuxtLink
        :to="identityTo"
        data-part="portal-identity"
      >
        {{ t('dojo.portal.state.identify') }}
      </NuxtLink>
    </UiNotice>
    <div class="cfg-card__foot">
      <UiButton
        :variant="portal.on ? 'quiet' : 'secondary'"
        :class="{ 'turn-off': portal.on }"
        :busy="busy"
        :data-part="portal.on ? 'portal-turn-off' : 'portal-turn-on'"
        @click="emit('toggle')"
      >
        {{ t(portal.on ? 'dojo.portal.turnOff.action' : 'dojo.portal.turnOn.action') }}
      </UiButton>
    </div>
  </ConfigCard>
</template>

<style scoped>
.where {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.where > :first-child {
  width: 100%;
}

.turn-off {
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the card's */
}
</style>
