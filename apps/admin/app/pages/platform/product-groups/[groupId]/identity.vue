<script setup lang="ts">
import IdentityPanel from '../../../../components/config/IdentityPanel.vue';
import InstallationCopyField from '../../../../components/installation/InstallationCopyField.vue';
import { useProductGroup } from '../../../../components/platform/product-group-context';
import type { ConfigAction } from '../../../../utils/config-actions';

/**
 * «Identidad de clientes», a tab of a group's page (ADR-0116 §1, §2): how the group verifies its customers, and its group key, the `group-key` attribute its widget is mounted with
 * (for now, the group's id; docs/09-autenticacion.md). The panel has no API base to offer, so the key is shown alone, to copy.
 */
const { t } = useI18n();
const { group, submit: send } = useProductGroup();
const submit = (action: ConfigAction) => send(action);
</script>

<template>
  <div class="tab">
    <section
      class="tab__part"
      :aria-label="t('platform.productGroups.identity.title')"
    >
      <h2 class="tab__title">
        {{ t('platform.productGroups.identity.title') }}
      </h2>
      <p class="tab__text">
        {{ t('platform.productGroups.identity.description') }}
      </p>
      <IdentityPanel
        :group-id="group.id"
        :identity="group.customerIdentity"
        :submit="submit"
      />
    </section>
    <section
      class="tab__part"
      data-part="group-key"
      :aria-label="t('platform.productGroups.groupKey.title')"
    >
      <h2 class="tab__title">
        {{ t('platform.productGroups.groupKey.title') }}
      </h2>
      <p class="tab__text">
        {{ t('platform.productGroups.groupKey.description') }}
      </p>
      <InstallationCopyField
        :label="t('platform.productGroups.groupKey.title')"
        :value="group.id"
      />
    </section>
  </div>
</template>

<style scoped>
.tab {
  display: grid;
  gap: var(--space-5);
}

.tab__part {
  display: grid;
  gap: var(--space-2);
}

.tab__title {
  margin: 0;
  font-size: var(--text-lg);
}

.tab__text {
  margin: 0;
  max-width: 70ch;
  color: var(--color-ink-muted);
}
</style>
