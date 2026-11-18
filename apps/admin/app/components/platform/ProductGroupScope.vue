<script setup lang="ts">
import { computed, provide } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import { PRODUCT_GROUP_CONTEXT } from './product-group-context';
import type { ProductGroupContext } from './product-group-context';

/**
 * Gives the tabs of a group's page (ADR-0116) the group they show. The page mounts it only once the group is loaded, and its `group` is required, so a tab never sees an empty
 * group: while the group loads, after a failed read or once it is deleted, the page shows its own state and this scope, with its tabs, is not there.
 */
const props = defineProps<{ group: ProductGroup; address: ProductGroupContext['address']; submit: ProductGroupContext['submit'] }>();
provide(PRODUCT_GROUP_CONTEXT, { group: computed(() => props.group), address: props.address, submit: props.submit });
</script>

<template>
  <slot />
</template>
