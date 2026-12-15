<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

export interface FormNotice {
  id: string;
  /** The `data-part` of its line: the parts of the page are named for what they say. */
  part: 'subtopic-warning' | 'limit-reached' | 'file-quota-warning';
  text: string;
  /** The field a notice is about, when it has one: «Ver el campo» opens its details. */
  fieldId?: string;
}

/**
 * ADR-0152 §3: the real warnings of the «Formulario» page in one bar, collapsed until asked for: «N avisos sobre este formulario» with «Ver» / «Ocultar». It holds what is wrong
 * with the form itself (a list seen under one topic only, the limit of fields reached, the files that add up to more than a ticket may hold) and never an invitation, like the
 * e-mail line. There is no bar without notices. A notice about a field has «Ver el campo» (`show`), which also closes the bar so the details it points at are in view.
 */
const props = defineProps<{ notices: readonly FormNotice[] }>();
const emit = defineEmits<{ show: [fieldId: string] }>();
const { t } = useI18n();
const open = ref(false);
const listId = useId();
const count = computed(() => props.notices.length);

function show(fieldId: string): void {
  open.value = false;
  emit('show', fieldId);
}
</script>

<template>
  <section
    v-if="count > 0"
    class="notices"
    data-part="notices"
  >
    <button
      type="button"
      class="notices__toggle"
      data-part="notices-toggle"
      :aria-expanded="open"
      :aria-controls="listId"
      @click="open = !open"
    >
      <UiIcon
        name="triangle-alert"
        :size="18"
      />
      <span class="notices__title">{{ t('config.formFields.notices.title', { count }, count) }}</span>
      <span class="notices__action">{{ open ? t('config.formFields.notices.hide') : t('config.formFields.notices.show') }}</span>
    </button>
    <ul
      v-if="open"
      :id="listId"
      class="notices__list"
      :aria-label="t('config.formFields.notices.list')"
    >
      <li
        v-for="notice in notices"
        :key="notice.id"
        :data-part="notice.part"
      >
        {{ notice.text }}
        <UiButton
          v-if="notice.fieldId !== undefined"
          variant="link"
          @click="show(notice.fieldId)"
        >
          {{ t('config.formFields.notices.seeField') }}
        </UiButton>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.notices {
  color: var(--color-ink);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}

.notices__toggle {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font: inherit;
  color: inherit;
  text-align: start;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.notices__title {
  flex: 1;
  font-weight: 700;
}

.notices__action {
  font-size: var(--text-sm);
  text-decoration: underline;
}

.notices__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0 var(--space-4) var(--space-3) var(--space-7);
  font-size: var(--text-sm);
}
</style>
