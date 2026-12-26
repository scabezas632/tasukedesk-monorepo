<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { usePeopleRoles } from '../../composables/usePeopleRoles';
import { APPLICATIONS, APPLICATION_ICONS } from '../../utils/applications';
import type { ApplicationId } from '../../utils/applications';
import { APPLICATION_ROLES, grantableProducts, isDojoRole } from '../../utils/platform-admin';
import type { AgentRow, PanelRole, ProductChoice } from '../../utils/platform-admin';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';

/** «Dar un rol»: the application, the product (one where the person has no role in that application) and the role, each explained. A sheet: it is a list to go through. */
const props = defineProps<{ row: AgentRow | undefined; products: readonly ProductChoice[]; initialApplication: ApplicationId | ''; submit: SubmitAction }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();
const roleCards = usePeopleRoles();
const formId = useId();

const action = useDialogAction(props.submit);
const application = ref<ApplicationId>('desk');
const product = ref('');
const role = ref<PanelRole>('AGENT');
const productError = ref<string>();

const choices = computed(() => (props.row === undefined ? [] : grantableProducts(props.row, props.products, application.value).map((entry) => ({ value: entry.id, label: entry.name }))));
/** ADR-0173 §9: the role of Shirase has no product; who holds it, or administers the organization, has nothing more to be given there. */
const publisher = computed(() => application.value === 'shirase');
const held = computed(() => (publisher.value ? props.row?.accesses.find((line) => line.key === 'shirase') : undefined));
const nothingToGive = computed(() => (publisher.value ? held.value !== undefined : choices.value.length === 0));
const applicationCards = computed(() => APPLICATIONS.map((value) => ({ value, label: t(`shell.applications.${value}`), hint: t(`shell.applications.lines.${value}`) })));

/** The product is chosen already when there is only one; otherwise it stays if it still can be chosen. */
function chooseApplication(next: ApplicationId): void {
  application.value = next;
  role.value = APPLICATION_ROLES[next].first;
  productError.value = undefined;
  if (choices.value.length === 1) product.value = choices.value[0]!.value;
  else if (!choices.value.some((choice) => choice.value === product.value)) product.value = '';
}
watch(
  () => props.row,
  (row) => {
    if (row === undefined) return;
    product.value = '';
    action.reset();
    chooseApplication(props.initialApplication === '' ? APPLICATIONS[0]! : props.initialApplication);
  },
);

async function grant(): Promise<void> {
  const row = props.row;
  if (row === undefined || action.busy.value || nothingToGive.value) return;
  if (publisher.value) {
    if (await action.run({ kind: 'agent.grantPublisher', agentId: row.id })) emit('close');
    return;
  }
  if (product.value === '') return void (productError.value = t('platform.agents.productRequired'));
  productError.value = undefined;
  const [chosen, target] = [role.value, { agentId: row.id, productId: product.value }];
  if (chosen === 'PUBLISHER') return;
  if (await action.run(isDojoRole(chosen) ? { kind: 'agent.grantKnowledgeRole', ...target, role: chosen } : { kind: 'agent.grantRole', ...target, role: chosen })) emit('close');
}
</script>

<template>
  <UiDialog
    :open="row !== undefined"
    :title="t('platform.agents.grantTitle', { name: row?.name ?? '' })"
    sheet
    @close="emit('close')"
  >
    <form
      :id="formId"
      class="grant"
      novalidate
      @submit.prevent="grant"
    >
      <UiOptionCards
        data-part="application-choice"
        stacked
        name="grant-application"
        :legend="t('platform.agents.application')"
        :model-value="application"
        :options="applicationCards"
        @update:model-value="chooseApplication"
      >
        <template #lead="{ option }">
          <UiIcon :name="APPLICATION_ICONS[option.value]" />
        </template>
      </UiOptionCards>
      <p
        v-if="held"
        class="cfg-muted"
        data-part="already-publisher"
      >
        {{ t(held.administers ? 'platform.agents.administersAlready' : 'platform.agents.alreadyPublisher', { name: row?.name ?? '' }) }}
      </p>
      <template v-else-if="publisher">
        <UiOptionCards
          v-model="role"
          data-part="role-choice"
          stacked
          name="grant-role"
          :legend="t('platform.agents.roleLabel')"
          :options="roleCards(application)"
        />
        <UiNotice
          tone="info"
          silent
          data-part="publisher-note"
        >
          {{ t('platform.agents.publisherNote') }}
        </UiNotice>
      </template>
      <p
        v-else-if="choices.length === 0"
        class="cfg-muted"
        data-part="no-products"
      >
        {{ t('platform.agents.noProducts', { name: row?.name ?? '', application: t(`shell.applications.${application}`) }) }}
      </p>
      <template v-else>
        <UiSelect
          v-model="product"
          data-part="product"
          :label="t('platform.agents.productLabel')"
          :placeholder="t('platform.agents.productChoose')"
          :options="choices"
          :error="productError"
        />
        <UiOptionCards
          v-model="role"
          data-part="role-choice"
          stacked
          name="grant-role"
          :legend="t('platform.agents.roleLabel')"
          :options="roleCards(application)"
        />
      </template>
      <UiNotice
        v-if="action.error.value"
        tone="error"
        data-part="error"
      >
        {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
      </UiNotice>
    </form>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        type="submit"
        data-part="submit"
        :form="formId"
        :busy="action.busy.value"
        :disabled="nothingToGive"
      >
        {{ t('platform.agents.grantSubmit') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.grant {
  display: grid;
  gap: var(--space-4);
  padding-block: var(--space-4);
}

/* As wide as the cards above and below it. */
.grant :deep(select) {
  width: 100%;
}
</style>
