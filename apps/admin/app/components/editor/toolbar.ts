/** The side of a tool of the editor's bar, and the gap between two: a fixed square, so pressing one never changes the width of the bar. */
export const TOOL_SIZE = 32;
export const TOOL_GAP = 4;

/** The width `count` tools take, with the ⋯ button after them when `more`. */
const widthOf = (count: number, more: boolean, size: number, gap: number): number => {
  const buttons = count + (more ? 1 : 0);
  return buttons * size + Math.max(0, buttons - 1) * gap;
};

/**
 * How many of `count` tools stay in a bar `available` px wide; the others go into ⋯, which then takes the room of one. `always`: ⋯ is there anyway (it holds tools that
 * always live in it). A width not known yet (not measured, or a hidden bar that measures 0) keeps them all: the bar is never emptied by a measurement it could not make.
 */
export function toolsThatFit(available: number | undefined, count: number, always: boolean, size = TOOL_SIZE, gap = TOOL_GAP): number {
  if (available === undefined) return count;
  if (widthOf(count, always, size, gap) <= available) return count;
  let fitting = count - 1;
  while (fitting > 0 && widthOf(fitting, true, size, gap) > available) fitting -= 1;
  return fitting;
}
