import type { ReportCard, ReportCardResult, ReportFigures, ReportGroup, ReportKey } from '@tasuke/sdk';

/** Results of the cards of a dashboard (ADR-0192), as the API answers them. */
export const value = (id: string, name: string | null = null): ReportKey => ({ kind: 'VALUE', value: id, name });
export const NONE: ReportKey = { kind: 'NONE', value: null, name: null };
export const OTHERS: ReportKey = { kind: 'OTHERS', value: null, name: null };
export const group = (keys: ReportKey[], count: number, more: Partial<ReportFigures> = {}): ReportGroup => ({ id: JSON.stringify(keys.map((key) => [key.kind, key.value])), keys, figures: { count, ...more } });

export type ResultContent = Partial<ReportCardResult> & { readonly groups?: ReportGroup[]; readonly total?: ReportFigures; readonly overlaps?: boolean };
export function reportResult(content: ResultContent = {}): ReportCardResult {
  const { groups = [], total = { count: groups.reduce((sum, { figures }) => sum + figures.count, 0) }, overlaps = false, ...rest } = content;
  return {
    from: '2026-12-01', to: '2026-12-31', timeZone: 'America/Santiago', measure: 'TICKETS_CREATED', hours: null, groupings: [], missing: [],
    figures: { total, groups, groupsLeftOut: 0, chart: groups, overlaps, importedLeftOut: false },
    ...rest,
  };
}
export const reportCard = (content: Partial<ReportCard> = {}): ReportCard => ({
  id: '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04', title: 'Creados por tema', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS', place: { x: 0, y: 0, w: 12, h: 8 }, ...content,
});
