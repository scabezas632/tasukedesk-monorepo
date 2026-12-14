import { onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import type { RouteLocationNormalized } from 'vue-router';

/**
 * Asks before a navigation throws away what was typed in a page and not saved: the page shows its question while `asking`, and answers with `leave` or `stay`. `leaves` tells which
 * changes of the page's own address lose the changes (another rule, not a parameter that was dropped); leaving the page always does. The sign-in is never held: a session that ended
 * cannot save them. Closing or reloading the tab is asked by the browser, in its own words. Call it in the setup of a page.
 */
export function useUnsavedChanges(dirty: Ref<boolean>, leaves: (to: RouteLocationNormalized, from: RouteLocationNormalized) => boolean) {
  const asking = ref(false);
  let answer: ((leave: boolean) => void) | undefined;

  const decide = (leave: boolean): void => {
    asking.value = false;
    const decided = answer;
    answer = undefined;
    decided?.(leave);
  };
  const ask = (): Promise<boolean> => {
    decide(false); // a question still open is about a navigation this one replaced
    asking.value = true;
    return new Promise((resolve) => (answer = resolve));
  };

  onBeforeRouteLeave((to) => (dirty.value && to.path !== '/login' ? ask() : true));
  onBeforeRouteUpdate((to, from) => (dirty.value && leaves(to, from) ? ask() : true));

  const holdTab = (event: BeforeUnloadEvent): void => event.preventDefault();
  watch(
    dirty,
    (unsaved) => {
      if (unsaved) window.addEventListener('beforeunload', holdTab);
      else window.removeEventListener('beforeunload', holdTab);
    },
    { immediate: true, flush: 'sync' },
  );
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', holdTab);
    decide(false);
  });

  return { asking, leave: () => decide(true), stay: () => decide(false) };
}
