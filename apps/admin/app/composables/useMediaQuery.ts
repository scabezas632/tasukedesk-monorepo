import { onBeforeUnmount, onMounted, ref } from 'vue';

/** Whether a media query matches now, kept up to date. Only for what CSS cannot say, such as whether to show a back button. */
export function useMediaQuery(query: string) {
  const matches = ref(false);
  let list: MediaQueryList | undefined;
  const update = (event: { matches: boolean }): void => {
    matches.value = event.matches;
  };
  onMounted(() => {
    list = window.matchMedia(query);
    matches.value = list.matches;
    list.addEventListener('change', update);
  });
  onBeforeUnmount(() => list?.removeEventListener('change', update));
  return matches;
}
