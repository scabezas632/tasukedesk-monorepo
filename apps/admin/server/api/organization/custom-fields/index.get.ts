/** ADR-0120 §1: the custom field catalog of the organization (`GET /v1/organization/custom-fields`), archived fields included; the tenant admin and any PRODUCT_ADMIN read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.organizationCustomFieldsRead(options)));
