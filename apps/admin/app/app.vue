<script setup lang="ts">
import OrganizationScreen from './components/organization/OrganizationScreen.vue';
import { panelScreen } from './utils/organization';

// S9: where the panel is (single mode, an organization's subdomain, the base domain, an organization nobody has) decides whether the workspace shows at all.
const { data: organization, error: organizationError } = await useFetch('/api/organization', { key: 'panel-organization', $fetch: useApi() });
const screen = computed(() => panelScreen(organization.value, organizationError.value));
</script>

<template>
  <NuxtRouteAnnouncer />
  <OrganizationScreen
    v-if="screen.kind !== 'APP'"
    :screen="screen"
  />
  <NuxtLayout v-else>
    <NuxtPage />
  </NuxtLayout>
  <UiToastRegion />
</template>
