/** Linear ids are UUIDs; a bound that refuses anything else keeps text out of the stores, the events, the audit trail and the GraphQL variables. */
const LINEAR_ID = /^[A-Za-z0-9-]{1,64}$/;

export const isLinearId = (value: string): boolean => LINEAR_ID.test(value);
