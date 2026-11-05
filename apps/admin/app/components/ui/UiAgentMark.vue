<script setup lang="ts">
/**
 * A person as a small round mark with their initials, in one neutral tone (the API has no photo of an agent): a plain disc when their name gives no initials (`''`), an empty dashed ring for nobody (`undefined`). It is decoration beside a name that is always in words,
 * so the initials are generated content: never text of the option or menu item that holds it, and not read by assistive technology.
 */
defineProps<{ initials?: string | undefined }>();
</script>

<template>
  <span
    class="agent-mark"
    :class="{ 'agent-mark--nobody': initials === undefined }"
    data-part="agent-mark"
    :data-initials="initials === '' ? undefined : initials"
    aria-hidden="true"
  />
</template>

<style scoped>
.agent-mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.375rem;
  height: 1.375rem;
  font-size: 0.625rem;
  font-weight: 700;
  line-height: 1;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: 50%;
}

.agent-mark::before {
  content: attr(data-initials);
  content: attr(data-initials) / '';
}

.agent-mark--nobody {
  background: transparent;
  border-style: dashed;
}

.agent-mark:not([data-initials])::before {
  content: none;
}
</style>
