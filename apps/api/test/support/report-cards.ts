/** Cards of a report dashboard one under the other, from the top: two never share a cell of the grid (ADR-0192 §1). */
export const inColumn = <T extends object>(cards: readonly T[]): (T & { place: { x: number; y: number; w: number; h: number } })[] => cards.map((card, at) => ({ ...card, place: { x: 0, y: at * 8, w: 12, h: 8 } }));
