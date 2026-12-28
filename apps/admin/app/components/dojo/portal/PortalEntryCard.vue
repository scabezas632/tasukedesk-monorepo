<script setup lang="ts">
import { computed } from 'vue';
import type { AcademyPortal } from '@tasuke/sdk';
import type { PortalDraft, PortalField } from '../../../utils/academy-portal';
import ConfigCard from '../../config/ConfigCard.vue';
import InstallationCopyField from '../../installation/InstallationCopyField.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiSelect from '../../ui/UiSelect.vue';

/** ADR-0176 §2, §4 (presentational): the domain of the portal, one of the installation's, and how a customer comes in: whose account, the page that says who they are and where it hands them back. */
const props = defineProps<{ draft: PortalDraft; domains: AcademyPortal['domains']; errors: Partial<Record<PortalField, string>>; selfHosted: boolean }>();
const emit = defineEmits<{ change: [changes: Partial<PortalDraft>] }>();
const { t } = useI18n();

const options = computed(() => props.domains.map(({ name, taken }) => ({ value: name, label: taken ? t('dojo.portal.entry.taken', { domain: name }) : name, disabled: taken && name !== props.draft.domain })));
const returnUrl = computed(() => props.domains.find(({ name }) => name === props.draft.domain)?.returnUrl);
</script>

<template>
  <ConfigCard
    :title="t('dojo.portal.entry.title')"
    :purpose="t('dojo.portal.entry.purpose')"
  >
    <UiNotice
      v-if="domains.length === 0"
      tone="warning"
      silent
      tabindex="-1"
      data-part="portal-no-domains"
    >
      {{ t(selfHosted ? 'dojo.portal.entry.noDomains' : 'dojo.portal.entry.noDomainsHosted') }}
    </UiNotice>
    <UiSelect
      v-else
      data-part="portal-domain"
      :label="t('dojo.portal.entry.domain')"
      :placeholder="t('dojo.portal.entry.chooseDomain')"
      :options="options"
      :model-value="draft.domain"
      :error="errors.domain"
      :hint="t('dojo.portal.entry.domainHint')"
      @update:model-value="emit('change', { domain: $event })"
    />
    <UiInput
      data-part="portal-account"
      :label="t('dojo.portal.entry.account')"
      :hint="t('dojo.portal.entry.accountHint')"
      :model-value="draft.accountName"
      :error="errors.accountName"
      @update:model-value="emit('change', { accountName: $event })"
    />
    <UiInput
      data-part="portal-sign-in"
      type="url"
      :label="t('dojo.portal.entry.signIn')"
      :hint="t('dojo.portal.entry.signInHint')"
      :model-value="draft.signInUrl"
      :error="errors.signInUrl"
      @update:model-value="emit('change', { signInUrl: $event })"
    />
    <div
      v-if="returnUrl"
      class="return"
      data-part="portal-return"
    >
      <p class="return__label">
        {{ t('dojo.portal.entry.return') }}
      </p>
      <InstallationCopyField
        :label="t('dojo.portal.entry.return')"
        :value="returnUrl"
      />
      <p class="cfg-muted small">
        {{ t('dojo.portal.entry.returnHint') }}
      </p>
    </div>
  </ConfigCard>
</template>

<style scoped>
.small {
  margin-top: var(--space-1);
  font-size: var(--text-sm);
}

.return {
  display: grid;
  gap: var(--space-1);
}

.return__label {
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
