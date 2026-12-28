export const SERVICE_CATALOG_MODEL = Symbol('ServiceCatalogModel');
/** `MongoServiceCatalogRepository`: the components of an organization (`ServiceCatalogRepository`, ADR-0173 §3). */
export const SERVICE_CATALOG_REPOSITORY = Symbol('ServiceCatalogRepository');
export const BULLETIN_MODEL = Symbol('BulletinModel');
/** `MongoBulletinStore`: the bulletins of an organization, the `BulletinRepository`, the `BulletinReader` and the `AlertedIncidents` (ADR-0173 §2, §6). */
export const BULLETIN_STORE = Symbol('BulletinStore');
/** Bound by `IdentityModule`: the names of who wrote a bulletin (`BulletinAgentNames`). */
export const BULLETIN_AGENT_NAMES = Symbol('BulletinAgentNames');
/** Bound by `IdentityModule`: who may publish now (`BulletinPublishers`). */
export const BULLETIN_PUBLISHERS = Symbol('BulletinPublishers');
/** Bound by `NotificationsModule`: tells who publishes that the hour of a maintenance came, or that an alert left a draft (`BulletinNotifier`). */
export const BULLETIN_NOTIFIER = Symbol('BulletinNotifier');
/** Bound by `ContactsModule`: the companies a bulletin may be for (`BulletinCompanies`). */
export const BULLETIN_COMPANIES = Symbol('BulletinCompanies');
/** Bound by `ContactsModule`: the customers who read the bulletins, and what they said of them (`BulletinCustomers`). */
export const BULLETIN_CUSTOMERS = Symbol('BulletinCustomers');
/** Bound by `ContactsModule`: where an agent is help desk (`BulletinHelpDesk`). */
export const BULLETIN_HELP_DESK = Symbol('BulletinHelpDesk');
/** Bound by `TicketStoreModule`: how many tickets are linked to each bulletin (`BulletinTickets`). */
export const BULLETIN_TICKETS = Symbol('BulletinTickets');
/** `TicketingBulletinDirectory`, exported by `BulletinsModule`: what the ticketing context asks of the bulletins (its `BulletinDirectory`). */
export const TICKET_BULLETIN_DIRECTORY = Symbol('TicketBulletinDirectory');
/** `ProductsBulletinsWidgetDirectory`, bound by `ProductsModule`: the widgets of the organization (`WidgetDirectory`). */
export const BULLETINS_WIDGET_DIRECTORY = Symbol('BulletinsWidgetDirectory');
/** Bound by `ProductsModule`: the names of the products of the linked tickets (`BulletinProducts`). */
export const BULLETIN_PRODUCTS = Symbol('BulletinProducts');
/** The dependencies the use cases of the catalog share (`ServiceCatalogDeps`). */
export const SERVICE_CATALOG_DEPS = Symbol('ServiceCatalogDeps');
/** The dependencies the use cases of the bulletins share (`BulletinDeps`). */
export const BULLETIN_DEPS = Symbol('BulletinDeps');
export const MONITORING_CONNECTION_MODEL = Symbol('MonitoringConnectionModel');
/** `MongoMonitoringConnectionStore`: the connections with the monitoring, both the `MonitoringConnectionRepository` and the `MonitoringConnectionReader` (ADR-0173 §6). */
export const MONITORING_CONNECTION_STORE = Symbol('MonitoringConnectionStore');
export const MONITORED_SERVICE_MODEL = Symbol('MonitoredServiceModel');
/** `MongoMonitoredServiceStore`: the services of the monitoring, both the `MonitoredServiceRepository` and the `MonitoredServiceReader` (ADR-0173 §7). */
export const MONITORED_SERVICE_STORE = Symbol('MonitoredServiceStore');
export const MONITORING_SIGNAL_MODEL = Symbol('MonitoringSignalModel');
/** `MongoMonitoringSignalStore`: what the monitoring tools sent in the last days (`MonitoringSignals`). */
export const MONITORING_SIGNAL_STORE = Symbol('MonitoringSignalStore');
export const MONITORING_ALERT_MODEL = Symbol('MonitoringAlertModel');
/** `MongoMonitoringAlertStore`: the alerts of each incident (`MonitoringAlerts`, ADR-0173 §6). */
export const MONITORING_ALERT_STORE = Symbol('MonitoringAlertStore');
/** How many signals a connection may send in a minute, shared by every replica (`RateLimiter`). */
export const MONITORING_SIGNAL_RATE_LIMITER = Symbol('MonitoringSignalRateLimiter');
/** `CryptoMonitoringKeySecrets`: what touches the material of their keys (`MonitoringKeySecrets`). */
export const MONITORING_KEY_SECRETS = Symbol('MonitoringKeySecrets');
/** The dependencies the use cases of the monitoring share (`MonitoringAdministrationDeps` and `MonitoringReadingDeps`). */
export const MONITORING_DEPS = Symbol('MonitoringDeps');
/** Where a tool sends its signals, or `null` when the installation does not know its own public address (`string | null`). */
export const MONITORING_SIGNALS_URL = Symbol('MonitoringSignalsUrl');
export const STATUS_PAGES_MODEL = Symbol('StatusPagesModel');
/** `MongoStatusPagesRepository`: the public status pages of an organization (`StatusPagesRepository`, ADR-0173 §8). */
export const STATUS_PAGES_REPOSITORY = Symbol('StatusPagesRepository');
/** `ProductsStatusPageAppearanceDirectory`, bound by `ProductsModule`: how the public pages of an organization look (`StatusPageAppearanceDirectory`). */
export const STATUS_PAGE_APPEARANCE = Symbol('StatusPageAppearance');
/** `InstallationStatusPageLinks`: where those pages answer (`StatusPageLinks`). */
export const STATUS_PAGE_LINKS = Symbol('StatusPageLinks');
/** How often one address may open them (`RateLimiter`). */
export const STATUS_PAGE_RATE_LIMITER = Symbol('StatusPageRateLimiter');
/** What the use cases of those pages share. */
export const STATUS_PAGES_DEPS = Symbol('StatusPagesDeps');
