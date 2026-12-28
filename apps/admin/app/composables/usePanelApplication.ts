import { computed, onMounted, watch } from 'vue';
import type { Ref } from 'vue';
import { applicationInUse, applicationsOf, redirectFor } from '../utils/applications';
import type { ApplicationId } from '../utils/applications';

/**
 * ADR-0170 §8: which applications of the panel the agent has and which one is open: the one of the address, or the last one used on a page read in it too («Mi perfil», the configuration
 * that it shares with Desk). The last one used belongs to the tab, and a cookie keeps it for the next tab or visit, as with the product in use (`useWorkspace`): loading «Personas» again stays in Dojo.
 * `detour` is where to take them when the address is of an application they do not have.
 */
export function usePanelApplication() {
  const route = useRoute();
  const { agent } = useWorkspace();
  const usedLast = useCookie<ApplicationId>('tasuke_application', { maxAge: 60 * 60 * 24 * 180, sameSite: 'lax', default: () => 'desk' });
  const last = useState<ApplicationId>('application-in-use', () => usedLast.value);
  const applications = computed<readonly ApplicationId[]>(() => (agent.value === undefined ? [] : applicationsOf(agent.value)));
  const application = computed(() => applicationInUse(route.path, last.value, applications.value));
  return {
    applications,
    application,
    detour: computed(() => (agent.value === undefined ? undefined : redirectFor(agent.value, route.path))),
    /** The layout's: remembers the application open, for the pages read in more than one. */
    remember: (): void =>
      void watch(
        application,
        (open) => {
          last.value = open;
          usedLast.value = open;
        },
        { immediate: true },
      ),
  };
}

/** The layout's: takes the agent out of a page they cannot stay on, once it is mounted (nothing navigates while the page is being set up). The address is replaced. */
export function followDetour(detour: Ref<string | undefined>, navigate: (to: string) => unknown, whenMounted: (hook: () => void) => void = onMounted): void {
  whenMounted(() => {
    watch(
      detour,
      (to) => {
        if (to !== undefined) void navigate(to);
      },
      { immediate: true },
    );
  });
}
