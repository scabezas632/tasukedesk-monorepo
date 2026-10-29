<script setup lang="ts">
import { ref } from 'vue';
import type { Company } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanCompanyName, cleanDomain } from '../../utils/companies';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiChip from '../ui/UiChip.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * The settings of one company, on its page: its name and the e-mail domains whose customers belong to it. They are kept by the platform admin (ADR-0032), so the page shows this only to them;
 * the API decides. Creating a company stays on the list of companies. Adding a domain says first what it does (ADR-0092 §6): the contacts of it without company, and their non-closed
 * tickets without company, take this company.
 */
const props = defineProps<{ company: Company; submit: SubmitAction }>();
const { t } = useI18n();

// Renaming.
const renaming = ref(false);
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(): void {
  renameDraft.value = props.company.name;
  renameError.value = undefined;
  renameAction.reset();
  renaming.value = true;
}
async function rename(): Promise<void> {
  const company = props.company;
  const name = cleanCompanyName(renameDraft.value);
  if (!name.ok) return void (renameError.value = t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.companies.nameTooLong'));
  renameError.value = undefined;
  if (name.value === company.name || (await renameAction.run({ kind: 'company.rename', companyId: company.id, name: name.value }))) renaming.value = false;
}

// Removing a domain: confirmed first, because the domain stops finding the company for new addresses (the customers already in the company stay in it).
const removing = ref<string>();
const removeAction = useDialogAction(props.submit);
function openRemoveDomain(domain: string): void {
  removing.value = domain;
  removeAction.reset();
}
async function removeDomain(): Promise<void> {
  const domain = removing.value;
  if (domain === undefined) return;
  if (await removeAction.run({ kind: 'company.removeDomain', companyId: props.company.id, domain })) removing.value = undefined;
}

// Adding a domain.
const adding = ref(false);
const domainAction = useDialogAction(props.submit);
const domainDraft = ref('');
const domainError = ref<string>();
function openDomain(): void {
  domainDraft.value = '';
  domainError.value = undefined;
  domainAction.reset();
  adding.value = true;
}
async function addDomain(): Promise<void> {
  const domain = cleanDomain(domainDraft.value);
  if (!domain.ok) return void (domainError.value = t(domain.reason === 'EMPTY' ? 'config.companies.domainEmpty' : 'config.companies.domainTooLong'));
  domainError.value = undefined;
  if (await domainAction.run({ kind: 'company.addDomain', companyId: props.company.id, domain: domain.value })) adding.value = false;
}
</script>

<template>
  <div class="settings">
    <section
      class="settings__part"
      aria-labelledby="company-settings-name"
    >
      <h2 id="company-settings-name">
        {{ t('config.name.label') }}
      </h2>
      <div class="settings__line">
        <span
          class="cfg-strong"
          data-part="company-name"
        >{{ company.name }}</span>
        <UiButton
          variant="secondary"
          data-part="rename"
          :aria-label="t('config.companies.renameOf', { company: company.name })"
          @click="openRename"
        >
          {{ t('config.companies.rename') }}
        </UiButton>
      </div>
    </section>

    <section
      class="settings__part"
      aria-labelledby="company-settings-domains"
    >
      <h2 id="company-settings-domains">
        {{ t('config.companies.columns.domains') }}
      </h2>
      <div class="settings__line">
        <ul
          v-if="company.domains.length > 0"
          class="cfg-chips"
        >
          <UiChip
            v-for="domain in company.domains"
            :key="domain"
            data-part="domain"
            :remove-label="t('config.companies.removeDomainOf', { domain, company: company.name })"
            remove-part="remove-domain"
            @remove="openRemoveDomain(domain)"
          >
            {{ domain }}
          </UiChip>
        </ul>
        <span
          v-else
          class="cfg-muted"
          data-part="no-domains"
        >{{ t('config.companies.noDomains') }}</span>
        <UiButton
          variant="secondary"
          data-part="add-domain"
          :aria-label="t('config.companies.addDomainOf', { company: company.name })"
          @click="openDomain"
        >
          {{ t('config.companies.addDomain') }}
        </UiButton>
      </div>
    </section>

    <ConfigDialog
      :open="renaming"
      :title="t('config.companies.renameTitle', { company: company.name })"
      :submit-label="t('config.companies.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = false"
    >
      <UiInput
        v-model="renameDraft"
        :label="t('config.name.label')"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="removing !== undefined"
      :title="t('config.companies.removeDomainTitle', { domain: removing ?? '' })"
      :submit-label="t('config.companies.removeDomainSubmit')"
      :busy="removeAction.busy.value"
      :error="removeAction.error.value"
      @submit="removeDomain"
      @close="removing = undefined"
    >
      <p>{{ t('config.companies.removeDomainText', { domain: removing ?? '', company: company.name }) }}</p>
    </ConfigDialog>

    <ConfigDialog
      :open="adding"
      :title="t('config.companies.domainTitle', { company: company.name })"
      :submit-label="t('config.companies.domainSubmit')"
      :busy="domainAction.busy.value"
      :error="domainAction.error.value"
      @submit="addDomain"
      @close="adding = false"
    >
      <UiInput
        v-model="domainDraft"
        :label="t('config.companies.domainLabel')"
        :hint="t('config.companies.domainHint')"
        :maxlength="512"
        required
        :error="domainError"
      />
      <p
        class="cfg-muted"
        data-part="domain-link-notice"
      >
        {{ t('config.companies.domainLinkNotice') }}
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.settings {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}

.settings__part {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.settings__part h2 {
  margin: 0;
}

.settings__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
