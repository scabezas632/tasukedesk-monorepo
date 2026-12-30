import { readonly, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { AgentMe, TasuCategory } from '@tasuke/sdk';
import { knownTasuCategory, readStoredTasuCategory, storeTasuCategory } from '../utils/tasu';

const category = ref<TasuCategory>();
/** The reading of the organization that was worn last. */
let followed: AgentMe['tenant'] | undefined;

/**
 * ADR-0185 §3: the category of Tasu the whole panel wears, the organization's. The layout says which one it is once `GET /v1/me` answers, and «Marca» as soon as it is saved; until then, and
 * before the sign-in, it is the last one this browser saw. The panel has no SSR, so a module can hold it.
 */
export function usePanelTasu(): { readonly category: Readonly<Ref<TasuCategory>>; readonly wear: (category: string | undefined) => void } {
  category.value ??= readStoredTasuCategory();
  return {
    category: readonly(category as Ref<TasuCategory>),
    wear(next) {
      category.value = knownTasuCategory(next);
      storeTasuCategory(category.value);
    },
  };
}

/**
 * The layout's half: the Tasu of the organization of whoever is signed in. An API that does not say it yet has only General. Each reading counts once: a layout that comes back (after the
 * error page) still has the agent it read before, and what «Marca» saved since then is newer.
 */
export function followOrganizationTasu(agent: Readonly<Ref<AgentMe | undefined>>): void {
  const { wear } = usePanelTasu();
  watch(
    () => agent.value?.tenant,
    (organization) => {
      if (organization === undefined || organization === followed) return;
      followed = organization;
      wear(organization.tasuCategory);
    },
    { immediate: true },
  );
}
