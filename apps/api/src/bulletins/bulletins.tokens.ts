export const SERVICE_CATALOG_MODEL = Symbol('ServiceCatalogModel');
/** `MongoServiceCatalogRepository`: the components of an organization (`ServiceCatalogRepository`, ADR-0173 §3). */
export const SERVICE_CATALOG_REPOSITORY = Symbol('ServiceCatalogRepository');
export const BULLETIN_MODEL = Symbol('BulletinModel');
/** `MongoBulletinStore`: the bulletins of an organization, both the `BulletinRepository` and the `BulletinReader` (ADR-0173 §2). */
export const BULLETIN_STORE = Symbol('BulletinStore');
/** Bound by `IdentityModule`: the names of who wrote a bulletin (`BulletinAgentNames`). */
export const BULLETIN_AGENT_NAMES = Symbol('BulletinAgentNames');
/** Bound by `IdentityModule`: who may publish now (`BulletinPublishers`). */
export const BULLETIN_PUBLISHERS = Symbol('BulletinPublishers');
/** Bound by `NotificationsModule`: tells an agent that the hour of a maintenance came (`MaintenanceNotifier`). */
export const MAINTENANCE_NOTIFIER = Symbol('MaintenanceNotifier');
/** Bound by `ContactsModule`: the companies a bulletin may be for, and the one of a customer (`BulletinCompanies`). */
export const BULLETIN_COMPANIES = Symbol('BulletinCompanies');
/** `ProductsBulletinsWidgetDirectory`, bound by `ProductsModule`: the widgets of the organization (`WidgetDirectory`). */
export const BULLETINS_WIDGET_DIRECTORY = Symbol('BulletinsWidgetDirectory');
/** The dependencies the use cases of the catalog share (`ServiceCatalogDeps`). */
export const SERVICE_CATALOG_DEPS = Symbol('ServiceCatalogDeps');
/** The dependencies the use cases of the bulletins share (`BulletinDeps`). */
export const BULLETIN_DEPS = Symbol('BulletinDeps');
