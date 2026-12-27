<script setup lang="ts">
import { computed } from 'vue';
import { fewNames } from '../../utils/prepared-draft';

/** «Por ibuilder-auth y login-web»: the services that brought a component to a bulletin. Their names are somebody else's text, shown as text. */
const props = defineProps<{ services: readonly string[] }>();
const { t, locale } = useI18n();

const parts = computed(() => {
  const { names, more } = fewNames(props.services);
  const listed = more === 0 ? names : [...names, t('shirase.bulletins.companies.more', { count: more }, more)];
  let named = 0;
  return new Intl.ListFormat(locale.value, { type: 'conjunction' }).formatToParts(listed).map(({ type, value }) => ({ value, isName: type === 'element' && named++ < names.length }));
});
</script>

<template>
  <span
    class="brought"
    data-part="brought-by"
  >
    {{ t('shirase.bulletins.alerts.by') }}
    <template
      v-for="(part, index) in parts"
      :key="index"
    >
      <code
        v-if="part.isName"
        class="brought__name"
      >{{ part.value }}</code>
      <template v-else>
        {{ part.value }}
      </template>
    </template>
  </span>
</template>

<style scoped>
.brought {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.brought__name {
  font-family: var(--font-mono);
}
</style>
