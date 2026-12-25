import { APPLICATION_ROLES } from '../utils/platform-admin';
import type { ApplicationId } from '../utils/applications';

/** The roles of an application as option cards: each one named and explained. */
export function usePeopleRoles() {
  const { t } = useI18n();
  return (application: ApplicationId) => APPLICATION_ROLES[application].roles.map((value) => ({ value, label: t(`platform.roles.${value}`), hint: t(`platform.agents.roleHints.${value}`) }));
}
