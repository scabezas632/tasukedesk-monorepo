export const SERVICE_CATALOG_MODEL = Symbol('ServiceCatalogModel');
/** `MongoServiceCatalogRepository`: the components of an organization (`ServiceCatalogRepository`, ADR-0173 §3). */
export const SERVICE_CATALOG_REPOSITORY = Symbol('ServiceCatalogRepository');
/** `ProductsBulletinsWidgetDirectory`, bound by `ProductsModule`: the widgets of the organization (`WidgetDirectory`). */
export const BULLETINS_WIDGET_DIRECTORY = Symbol('BulletinsWidgetDirectory');
/** The dependencies the use cases of the catalog share (`ServiceCatalogDeps`). */
export const SERVICE_CATALOG_DEPS = Symbol('ServiceCatalogDeps');
