import { computed, reactive, watch } from 'vue';
import type { BulletinAlerts } from '@tasuke/sdk';
import type { DraftForm } from '../utils/bulletins';

/** Tells the table what a customer notices when each service fails, for its next alerts. Answers the names of the ones it kept. */
export type RememberServices = (services: ReadonlyArray<{ readonly name: string; readonly componentIds: readonly string[] }>) => Promise<readonly string[]>;

interface ServiceChoicesOptions {
  readonly alerts: () => BulletinAlerts | null;
  readonly components: () => DraftForm['components'];
  readonly change: (components: DraftForm['components']) => void;
  /** `undefined` for who may not change the table. */
  readonly remember: () => RememberServices | undefined;
}

/**
 * ADR-0173 §7, in the draft of an alert: what a person says here of the services that the table does not know yet. A component chosen for one goes into the bulletin, and leaves it with
 * the last service that brought it, whether the table says so or a person here, never when it was there before. The table is told only once the draft was saved or discarded (`keep`),
 * of the ones left ticked.
 */
export function useServiceChoices({ alerts, components, change, remember }: ServiceChoicesOptions) {
  const chosen = reactive(new Map<string, readonly string[]>());
  const unticked = reactive(new Set<string>());
  const told = reactive(new Map<string, string>());
  /** What the table is being told: one saving after another, so what was chosen last is said last. */
  let telling: Promise<void> = Promise.resolve();
  /** The components that are in the bulletin only because of a service. */
  const brought = new Set<string>();

  const services = computed(() => alerts()?.services ?? []);
  const unknown = computed(() => services.value.filter(({ componentIds }) => componentIds.length === 0));
  const chosenOf = (name: string): readonly string[] => chosen.get(name) ?? [];
  const broughtBy = (componentId: string): string[] =>
    services.value.filter(({ name, componentIds }) => (componentIds.length > 0 ? componentIds : chosenOf(name)).includes(componentId)).map(({ name }) => name);

  function choose(name: string, componentIds: readonly string[]): void {
    const before = chosenOf(name);
    chosen.set(name, componentIds);
    const named = new Set(components().map(({ componentId }) => componentId));
    const added = componentIds.filter((id) => !named.has(id));
    const gone = before.filter((id) => brought.has(id) && broughtBy(id).length === 0);
    for (const id of added) brought.add(id);
    change([...components().filter(({ componentId }) => !gone.includes(componentId)), ...added.map((componentId) => ({ componentId, impact: null }))]);
  }

  // One that left the bulletin, whoever took it out, is no longer what a service was given here.
  watch(
    () => components().map(({ componentId }) => componentId),
    (ids) => {
      for (const id of brought) if (!ids.includes(id)) brought.delete(id);
      for (const [name, given] of chosen) if (given.some((id) => !ids.includes(id))) chosen.set(name, given.filter((id) => ids.includes(id)));
    },
  );

  /** What the table is to be told with the next saving. */
  const pending = computed(() =>
    remember() === undefined ? [] : unknown.value.map(({ name }) => name).filter((name) => chosenOf(name).length > 0 && !unticked.has(name) && told.get(name) !== chosenOf(name).join()),
  );

  return {
    unknown,
    chosenOf,
    choose,
    isTicked: (name: string): boolean => !unticked.has(name),
    tick(name: string, on: boolean): void {
      if (on) unticked.delete(name);
      else unticked.add(name);
    },
    /** The services that brought a component: by the table, or because they were given it here. */
    broughtBy,
    pending,
    /** Nobody waits for the table: the draft goes on whatever it answers. What it did not keep is said again with the next saving. */
    keep(): void {
      const [tell, said] = [remember(), pending.value.map((name) => ({ name, componentIds: chosenOf(name) }))];
      if (tell === undefined || said.length === 0) return;
      for (const { name, componentIds } of said) told.set(name, componentIds.join());
      telling = telling.then(async () => {
        const kept = await tell(said).catch((): readonly string[] => []);
        for (const { name, componentIds } of said) if (!kept.includes(name) && told.get(name) === componentIds.join()) told.delete(name);
      });
    },
    forget(): void {
      chosen.clear();
      unticked.clear();
      brought.clear();
    },
  };
}
