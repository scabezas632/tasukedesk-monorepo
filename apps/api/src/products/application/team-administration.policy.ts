import { ProductConfigurationPolicy } from './product-configuration.policy.js';

/** Teams, their levels and their members are product configuration (ADR-0017): the same rule, kept under the name the team use cases know. */
export class TeamAdministrationPolicy extends ProductConfigurationPolicy {}
