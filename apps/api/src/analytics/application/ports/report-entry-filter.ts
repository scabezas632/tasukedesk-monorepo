/**
 * ADR-0116 §15: narrows a product report to the tickets that entered through this group and/or this alias of a group (both must match when both are given; an
 * alias implies its group). Ids only, never a label. A value that is not an id matches nothing; an empty filter is the whole report. Rows recorded before groups
 * have neither, so a filter leaves them out.
 */
export interface ReportEntryFilter {
  readonly groupId?: string;
  readonly aliasId?: string;
}

/** The filter of a query without the fields it left out, so stores and spies see only what was asked. */
export const reportEntryFilterOf = (query: { readonly groupId?: string | undefined; readonly aliasId?: string | undefined }): ReportEntryFilter => ({
  ...(query.groupId === undefined ? {} : { groupId: query.groupId }),
  ...(query.aliasId === undefined ? {} : { aliasId: query.aliasId }),
});
