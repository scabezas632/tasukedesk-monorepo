import { keepStorageReadable } from '../utils/refused-storage';

/** Runs ahead of every other plugin, those of the modules too: see `keepStorageReadable`. */
export default defineNuxtPlugin({
  name: 'refused-storage',
  enforce: 'pre',
  setup() {
    keepStorageReadable(window as unknown as Record<string, unknown>);
  },
});
