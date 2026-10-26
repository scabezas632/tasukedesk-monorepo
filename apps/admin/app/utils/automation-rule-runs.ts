import type { AutomationRuleRun, AutomationRuleRunActionsItem } from '@tasuke/sdk';

type Translate = (key: string, params?: Record<string, string | number>) => string;
type HasKey = (key: string) => boolean;

const UNKNOWN_EVENT = 'config.automations.runs.unknownEvent';
const UNKNOWN_ACTION = 'config.automations.runs.unknownAction';

/** i18n key for what triggered the run (`null` = hourly time check). */
export function runEventLabelKey(event: AutomationRuleRun['event']): string {
  if (event === null) return 'config.automations.runs.timeCheck';
  return `config.automations.trigger.event.${event}`;
}

/** i18n key for an action type in the run log. */
export function runActionLabelKey(type: AutomationRuleRunActionsItem['type']): string {
  return `config.automations.runs.action.${type}`;
}

/** i18n key for how an action ended. */
export function runOutcomeLabelKey(outcome: AutomationRuleRunActionsItem['outcome']): string {
  return `config.automations.runs.outcome.${outcome}`;
}

export function runEventLabel(event: AutomationRuleRun['event'], t: Translate, te: HasKey): string {
  const key = runEventLabelKey(event);
  return te(key) ? t(key) : t(UNKNOWN_EVENT);
}

/** One line per action in a run, for the history list. */
export function describeRunActions(run: AutomationRuleRun, t: Translate, te: HasKey, refused: (code: string) => string): string[] {
  return run.actions.map((action) => {
    const actionKey = runActionLabelKey(action.type);
    const label = te(actionKey) ? t(actionKey) : t(UNKNOWN_ACTION);
    const outcome = t(runOutcomeLabelKey(action.outcome));
    if (action.outcome === 'REFUSED' && action.code !== undefined) return `${label}: ${outcome} (${refused(action.code)})`;
    return `${label}: ${outcome}`;
  });
}
