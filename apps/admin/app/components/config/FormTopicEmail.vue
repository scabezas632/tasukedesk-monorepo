<script setup lang="ts">
import { computed } from 'vue';
import type { AutomationRule, CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { withRule } from '../../utils/automation-address';
import { emailLineOf } from '../../utils/missing-fields-suggestion';
import { PRODUCT_PARAMETER } from '../../utils/product-address';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0152 §7, ADR-0145 §4: what the topic in view says about asking by e-mail, in one neutral line (information, never a warning) and only for a product that receives e-mail, a topic
 * (not the base form) and rules that could be read, when the topic requires fields the customer can answer. If a rule that is on and reaches the topic already asks for them with the
 * link, the line says which and links to it («Ver regla»). If not, it says what ADR-0145 §4 suggests, with the rule to create or edit: `suggest` carries the topic, and the page opens
 * the rule editor unsaved. It informs; it never writes a rule.
 */
const props = defineProps<{
  productId: string;
  catalog: CustomFieldCatalog;
  topics: readonly Topic[];
  /** The topic in view; `null` is the base form, which has none. */
  topicId: string | null;
  topicName: string;
  receivesEmail?: boolean;
  /** The product's automation rules; absent when they could not be read, and then nothing is said. */
  rules?: readonly AutomationRule[];
}>();
const emit = defineEmits<{ suggest: [topicId: string] }>();
const { t } = useI18n();

const line = computed(() => (props.receivesEmail !== true || props.rules === undefined || props.topicId === null ? undefined : emailLineOf(props.catalog, props.topics, props.rules, props.topicId)));
const rulePage = (ruleId: string): string => `/product/automations?${new URLSearchParams(withRule({ [PRODUCT_PARAMETER]: props.productId }, ruleId)).toString()}`;
const suggestion = computed(() => {
  const found = line.value;
  if (found?.kind !== 'SUGGESTION' || props.topicId === null) return undefined;
  const rule = found.suggestion.kind === 'CREATE' ? '' : found.suggestion.rule.name;
  return {
    topicId: props.topicId,
    text: t(`config.formFields.email.suggest.${found.suggestion.kind}`, { topic: props.topicName, rule }),
    action: found.suggestion.kind === 'CREATE' ? t('config.formFields.email.create') : t('config.formFields.email.edit', { rule }),
  };
});
</script>

<template>
  <p
    v-if="line?.kind === 'COVERED'"
    class="email"
    data-part="email-covered"
  >
    <UiIcon
      class="email__mark"
      name="mail"
      :size="16"
    />
    <span class="email__text">{{ t('config.formFields.email.covered', { rule: line.rule.name }) }}</span>
    <NuxtLink
      class="email__link"
      :to="rulePage(line.rule.id)"
    >
      {{ t('config.formFields.email.seeRule') }}
    </NuxtLink>
  </p>
  <p
    v-else-if="suggestion !== undefined"
    class="email"
    data-part="email-suggestion"
  >
    <UiIcon
      class="email__mark"
      name="info"
      :size="16"
    />
    <span class="email__text">{{ suggestion.text }}</span>
    <UiButton
      variant="secondary"
      @click="emit('suggest', suggestion.topicId)"
    >
      {{ suggestion.action }}
    </UiButton>
  </p>
</template>

<style scoped>
.email {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin: 0 0 var(--space-3);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.email__mark {
  flex: none;
  color: var(--color-ink-muted);
}

.email__text {
  flex: 1 1 16rem;
}

.email__link {
  font-weight: 700;
  color: var(--color-action-text);
  text-decoration: underline;
}
</style>
